"""Exercise the same connector against inert HTML and Chromium-rendered fixtures."""
from email.message import Message
import importlib.util
import json
import os
from pathlib import Path
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("connector", Path(__file__).with_name("forecast-page-connector.py"))
connector = importlib.util.module_from_spec(spec)
spec.loader.exec_module(connector)
URL = "https://weather.example/forecast"
TASK = {
    "version": 1, "id": "job-fixture", "requestedAt": "2026-12-18T18:00:00Z",
    "source": {"id": "fixture", "url": URL, "origin": "https://weather.example", "kind": "published-forecast", "mode": "browser"},
    "location": {"latitude": 12.34, "longitude": 56.78, "label": "Sample City"},
}
RECIPE = {
    "url": URL, "point": [12.34, 56.78], "method": "get", "location": "h1",
    "rows": ".forecast-row", "issuedAt": {"selector": "time.issued", "attribute": "datetime"},
    "fields": {
        "validAt": {"selector": "time", "attribute": "datetime"},
        "temperatureC": {"selector": ".temperature", "unit": "f"},
        "windSpeedKmh": {"selector": ".wind", "unit": "mph"},
        "precipitationMm": {"selector": ".amount", "unit": "in"},
        "condition": ".condition",
    },
}
ROW = """<article class='forecast-row'><time datetime='2026-12-19T08:00:00-08:00'></time>
 <span class='temperature'>41°F<span hidden>ignore</span></span><span class='wind'>10 mph</span>
 <span class='amount'>—</span><span class='condition'>Cloudy</span></article>"""
BODY = """<!DOCTYPE html><meta charset="utf-8"><h1>Sample City</h1>
<time class="issued" datetime="2026-12-18T09:00:00-08:00"></time>""" + ROW


def now():
    return "2026-12-18T19:00:00Z"


class CaptureTests(unittest.TestCase):
    def test_get_preserves_source_valid_and_capture_times(self):
        result = connector.capture(TASK, RECIPE, read=lambda _: (BODY.encode(), "utf-8"), now=now)
        self.assertEqual(result["capturedAt"], now())
        self.assertEqual(result["issuedAt"], "2026-12-18T17:00:00Z")
        self.assertEqual(result["rows"], [{
            "validAt": "2026-12-19T16:00:00Z", "temperatureC": 5, "windSpeedKmh": 16.09344, "condition": "Cloudy",
        }])

    def test_wrong_place_and_challenge_never_fall_back(self):
        def forbidden(*_args):
            self.fail("Renderer should not be invoked")
        for bad in [BODY.replace("Sample City", "Other City"), BODY.replace("<h1>", "<form id='challenge-form'></form><h1>")]:
            with self.assertRaises(ValueError):
                connector.capture(TASK, dict(RECIPE, method="get-then-chromium"),
                                  read=lambda _: (bad.encode(), "utf-8"), render=forbidden, now=now)

    def test_explicit_fallback_and_strict_time_and_units(self):
        def rendered(url, task, recipe, stamp):
            return connector.extract(connector.Html(BODY.encode(), "utf-8"), task, recipe, url, stamp())
        self.assertEqual(len(connector.capture(TASK, dict(RECIPE, method="get-then-chromium"),
                         read=lambda _: (b"<h1>Sample City</h1>", None), render=rendered, now=now)["rows"]), 1)
        for bad in [BODY.replace("41°F", "41°C"), BODY.replace("08:00:00-08:00", "08:00:00")]:
            with self.assertRaises(ValueError):
                connector.capture(TASK, RECIPE, read=lambda _: (bad.encode(), "utf-8"), now=now)

    def test_weather_com_daily_keeps_dates_highs_and_lows_without_making_hourly_rows(self):
        url = "https://weather.com/us/example-state/city/sample-city/tenday"
        source = dict(TASK["source"], url=url, origin="https://weather.com")
        task = dict(TASK, source=source)
        recipe = {"publisher": "weather-com-daily", "url": url, "point": [12.34, 56.78], "method": "get",
                  "heading": "Sample City Daily Forecast", "locationText": "Sample City, Example State", "timezone": "America/Los_Angeles"}
        def row(index, title, low, high, chance, wind, condition):
            return f"""<a href='/us/example-state/city/sample-city/hourbyhour/day-{index}'><div><span>{title}</span>
             <div><span data-testid='PercentageValue'>{chance}%</span></div><span>{condition}</span>
             <div><span data-testid='TemperatureValue'>{low}°</span><span data-testid='TemperatureValue'>{high}°</span></div>
             <div><span data-testid='Wind'>{wind} mph</span><span data-testid='Wind'>SW</span></div></div></a>"""
        # Selectors, field order and labels observed on the ordinary Sample City page; synthetic numeric values for regression.
        html = "<h1>Sample City Daily Forecast</h1><h2>Sample City, Example State</h2>" + row(1, "Today", 32, 50, 35, 10, "Rain") + row(2, "Sat 19", 30, 48, 60, 8, "Rain")
        snap = connector.capture(task, recipe, read=lambda _: (html.encode(), "utf-8"), now=now)
        self.assertEqual(snap["rows"], [])
        self.assertNotIn("issuedAt", snap)
        self.assertEqual(snap["daily"][0], {"date": "2026-12-18", "highC": 10.0, "lowC": 0.0,
                                           "precipitationProbabilityPct": 35, "windSpeedKmh": 16.09344, "condition": "Rain"})
        self.assertEqual(snap["daily"][1]["date"], "2026-12-19")
        for broken in [html.replace("Sat 19", "Fri 19"), html.replace("mph", "km/h"), html.replace("Sample City, Example State", "Sample City, Different State")]:
            with self.assertRaises(ValueError):
                connector.capture(task, recipe, read=lambda _: (broken.encode(), "utf-8"), now=now)

    def test_source_place_and_network_bounds(self):
        for url in ["http://weather.example", "https://localhost", "https://192.168.0.1", URL + "?apiKey=secret"]:
            with self.assertRaises(ValueError):
                connector.checked_origin(url)
        with self.assertRaises(ValueError):
            connector.capture(TASK, dict(RECIPE, point=[0, 0]), now=now)

    @unittest.skipUnless(os.getenv("REGARDLESS_TEST_CHROMIUM"), "Set the fixture Chromium executable to run this test.")
    def test_chromium_extracts_javascript_and_blocks_unapproved_origin(self):
        from playwright.sync_api import BrowserType
        browser = os.environ["REGARDLESS_TEST_CHROMIUM"]
        launch = BrowserType.launch
        seen = []

        def launch_fixture(instance, **options):
            self.assertTrue(options.pop("chromium_sandbox"))
            # Only this isolated test executor lacks Chromium's own sandbox; transport stays mocked.
            return launch(instance, **options, executable_path=browser, chromium_sandbox=False)

        def network(url, **_):
            seen.append(url)
            headers = Message()
            if url == URL:
                headers["Content-Type"] = "text/html; charset=UTF-8"
                return 200, b"<h1>Sample City</h1><div id='out'></div><script src='/fixture.js'></script><script src='https://outside.example/no.js'></script>", headers
            self.assertEqual(url, "https://weather.example/fixture.js")
            headers["Content-Type"] = "application/javascript; charset=UTF-8"
            return 200, ("document.querySelector('#out').innerHTML=" + json.dumps(ROW) + ";").encode(), headers

        with patch.object(BrowserType, "launch", launch_fixture), patch.object(connector, "public_ipv4", return_value="8.8.8.8"), patch.object(connector, "page_get", network):
            result = connector.capture(TASK, dict(RECIPE, method="chromium"), now=now)
        self.assertEqual(result["rows"][0]["temperatureC"], 5)
        self.assertNotIn("https://outside.example/no.js", seen)


if __name__ == "__main__":
    unittest.main()
