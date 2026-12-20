"""Weather.com US public daily table, using only the forecast shown on the page."""
from datetime import datetime, timedelta
import re
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

WEEKDAY = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")
ROW = "a[href*='/hourbyhour/day-']"
TEMPERATURE = "[data-testid='TemperatureValue']"
OCCURRENCE = "[data-testid='PercentageValue']"
WIND = "[data-testid='Wind']"


def clean(value):
    return " ".join(value.split())


def one(dom, scope, selector, label):
    nodes = dom.matches(scope, selector, 2)
    if len(nodes) != 1:
        raise ValueError(f"Weather.com {label} layout changed.")
    return clean(dom.value(nodes[0], None))


def temperature(text):
    if text in {"", "—", "--", "-"}:
        return None
    found = re.fullmatch(r"([+−-]?\d{1,3})\s*°\s*F?", text)
    if not found:
        raise ValueError("Weather.com daily temperatures are not in the verified Fahrenheit layout.")
    return round((int(found[1].replace("−", "-")) - 32) * 5 / 9, 5)


def daily_table(dom, recipe, captured_at):
    local_day = datetime.fromisoformat(captured_at).astimezone(ZoneInfo(recipe["timezone"])).date()
    title, place = (clean(value) for value in (recipe["heading"], recipe["locationText"]))
    headings = [clean(dom.value(heading, None)) for heading in dom.matches(None, "h1", 10)]
    places = [clean(dom.value(heading, None)) for heading in dom.matches(None, "h2", 20)]
    if title not in headings or place not in places:
        raise ValueError("Weather.com forecast location does not match this recipe.")

    url_path = urlsplit(recipe["url"]).path
    if not re.fullmatch(r"/us/[a-z0-9-]+/city/[a-z0-9-]+/tenday", url_path):
        raise ValueError("This Weather.com recipe requires its ordinary US city daily page.")
    prefix = url_path.removesuffix("/tenday") + "/hourbyhour/day-"
    rows = dom.matches(None, ROW, 16)
    if not 2 <= len(rows) <= 15:
        raise ValueError("Could not identify Weather.com’s daily forecast rows.")
    result = []
    fahrenheit_confirmed = False
    for index, row in enumerate(rows):
        if dom.value(row, "href") != prefix + str(index + 1):
            raise ValueError("Weather.com daily rows are missing or out of order.")
        groups = dom.children(row)
        columns = dom.children(groups[0]) if groups else []
        if len(columns) < 4:
            raise ValueError("Weather.com daily row structure changed.")
        day = local_day + timedelta(days=index)
        label = clean(dom.value(columns[0], None))
        expected = WEEKDAY[day.weekday()] + " " + str(day.day)
        expected_padded = WEEKDAY[day.weekday()] + " " + f"{day.day:02d}"
        if label not in ({expected, expected_padded} | ({"Today", "Tonight"} if index == 0 else set())):
            raise ValueError("Weather.com day labels don't match the current local calendar. Capture stopped.")
        values = dom.matches(row, TEMPERATURE, 3)
        if len(values) != 2:
            raise ValueError("Weather.com no longer shows two daily temperature columns.")
        low, high = (temperature(clean(dom.value(value, None))) for value in values)
        if low is not None and high is not None and low > high:
            raise ValueError("Weather.com daily temperature columns appear swapped.")
        probability = one(dom, row, OCCURRENCE, "precipitation chance")
        rain = re.fullmatch(r"(\d{1,3})\s*%", probability)
        if not rain or int(rain[1]) > 100:
            raise ValueError("Weather.com precipitation probability format changed.")
        condition = clean(dom.value(columns[2], None))
        winds = [clean(dom.value(wind, None)) for wind in dom.matches(row, WIND, 3)]
        speed = next((found for value in winds if (found := re.fullmatch(r"(\d{1,3}) mph", value))), None)
        fahrenheit_confirmed |= speed is not None
        result.append({"date": day.isoformat(), "precipitationProbabilityPct": int(rain[1])})
        for key, value in [("lowC", low), ("highC", high), ("condition", condition[:120] or None),
                           ("windSpeedKmh", round(int(speed[1]) * 1.609344, 5) if speed else None)]:
            if value is not None:
                result[-1][key] = value
    if not fahrenheit_confirmed:
        raise ValueError("Couldn’t verify the Weather.com display uses US units.")
    return result
