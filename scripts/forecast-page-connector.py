#!/usr/bin/env python3
"""Deterministic operator-run connector for allowed, visibly published forecasts.

Use it with the existing sources run-browser subprocess contract. Nothing here
installs a scheduler, opens a signed-in browser, or archives an unreviewed result.
"""
import datetime as dt
import http.client
import ipaddress
import json
import os
from pathlib import Path
import re
import socket
import ssl
import sys
from urllib.parse import parse_qsl, urlsplit

from forecast_page_dom import Html, xpath_for
from weather_com_daily import daily_table, ROW as WEATHER_COM_ROWS

MAX_HTML = 1_500_000
MAX_JSON = 150_000
MAX_ROWS = 168
REQUEST_TIMEOUT = 8
UA = "Regardless-Forecast-Collector/1.0"
AUTH_QUERY = re.compile(r"(?:token|secret|password|api.?key|auth|sig(?:nature)?)", re.I)
ISO_TIME = re.compile(r"\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,6})?)?(?:Z|[+-]\d\d:\d\d)")
FIELD_UNITS = {
    "temperatureC": {"c": (1, 0), "f": (5 / 9, -32)},
    "precipitationMm": {"mm": (1, 0), "in": (25.4, 0)},
    "precipitationProbabilityPct": {"%": (1, 0)},
    "windSpeedKmh": {"km/h": (1, 0), "mph": (1.609344, 0)},
}


class MissingLayout(ValueError):
    """Only a missing expected element permits the explicit GET-to-Chromium fallback."""


def checked_origin(value):
    if not isinstance(value, str) or len(value) > 2048 or re.search(r"[\x00-\x20\x7f\\]", value):
        raise ValueError("Malformed publisher URL.")
    url = urlsplit(value)
    if (url.scheme != "https" or not url.hostname or url.netloc != url.hostname or
            "." not in url.hostname or url.hostname.endswith(".") or url.fragment or
            re.fullmatch(r"[\d.]+", url.hostname) or
            any(AUTH_QUERY.search(key) for key, _ in parse_qsl(url.query, keep_blank_values=True))):
        raise ValueError("A source must use public HTTPS with no credentials, token parameters or redirect.")
    return f"https://{url.hostname}"


def public_ipv4(host):
    answers = sorted({info[4][0] for info in socket.getaddrinfo(host, 443, socket.AF_INET, socket.SOCK_STREAM)})
    if not answers or any(not ipaddress.IPv4Address(value).is_global or
                          ipaddress.IPv4Address(value).is_multicast for value in answers):
        raise ValueError("Source is not a public IPv4 host.")
    return answers[0]


class PinnedHTTPS(http.client.HTTPSConnection):
    def __init__(self, host, address):
        super().__init__(host, 443, timeout=REQUEST_TIMEOUT, context=ssl.create_default_context())
        self.address = address

    def connect(self):
        socket_ = socket.create_connection((self.address, 443), timeout=self.timeout)
        try:
            self.sock = self._context.wrap_socket(socket_, server_hostname=self.host)
        except Exception:
            socket_.close()
            raise


def page_get(url, *, html_only=True, address=None):
    checked_origin(url)
    target = urlsplit(url)
    conn = PinnedHTTPS(target.hostname, address or public_ipv4(target.hostname))
    try:
        path = target.path or "/"
        if target.query:
            path += "?" + target.query
        conn.request("GET", path, headers={
            "User-Agent": UA, "Accept": "text/html" if html_only else "*/*", "Accept-Encoding": "identity",
        })
        response = conn.getresponse()
        if html_only and response.status != 200:
            raise ValueError(f"Publisher returned HTTP {response.status}; capture stopped.")
        if html_only and response.headers.get_content_type() not in {"text/html", "application/xhtml+xml"}:
            raise ValueError("Publisher did not return an HTML forecast page.")
        if response.headers.get("Content-Encoding", "identity").lower() != "identity":
            raise ValueError("Unsupported response encoding.")
        body = response.read(MAX_HTML + 1)
        if len(body) > MAX_HTML:
            raise ValueError("Forecast page exceeded the capture size limit.")
        return response.status, body, response.headers
    finally:
        conn.close()


def plain_get(url):
    _, body, headers = page_get(url)
    return body, headers.get_content_charset()


def selector(value):
    xpath_for(value)
    return value


def read_spec(value):
    if isinstance(value, str):
        return selector(value), None
    if not isinstance(value, dict) or set(value) - {"selector", "attribute", "unit"}:
        raise ValueError("Invalid field selector in the operator’s recipe.")
    attr = value.get("attribute")
    if attr is not None and (not isinstance(attr, str) or not re.fullmatch(r"(?:datetime|content|data-[a-z0-9-]{1,45})", attr)):
        raise ValueError("Read only datetime, content or data attributes.")
    return selector(value["selector"]), attr


class ChromiumDom:
    def __init__(self, page):
        self.page = page

    def matches(self, scope, query, limit):
        select = (self.page if scope is None else scope).locator(query)
        candidates = [select.nth(i) for i in range(min(select.count(), limit + 1))]
        return [item for item in candidates if item.evaluate("""element => {
          for (let node = element; node; node = node.parentElement) {
            const style = getComputedStyle(node);
            if (node.hidden || node.getAttribute('aria-hidden') === 'true' ||
                style.display === 'none' || style.visibility === 'hidden') return false;
          }
          return !element.closest('script,template,noscript,style,iframe');
        }""", timeout=1500)]

    @staticmethod
    def children(node):
        return node.locator("xpath=./*").all()[:32]

    def value(self, node, attr):
        return (node.get_attribute(attr, timeout=1500) if attr else node.inner_text(timeout=1500)) or ""


def selected(dom, scope, spec, required=False):
    query, attr = read_spec(spec)
    matches = dom.matches(scope, query, 2)
    if len(matches) > 1:
        raise ValueError("A field selector matched more than one visible element.")
    if not matches:
        if required:
            raise MissingLayout("A required forecast element is missing.")
        return ""
    value = dom.value(matches[0], attr)
    if not isinstance(value, str) or len(value) > 250:
        raise ValueError("Invalid-sized weather field.")
    return " ".join(value.split())


def utc(value):
    if not ISO_TIME.fullmatch(value):
        raise ValueError("Forecast timestamps must be explicit ISO instants with an offset.")
    return dt.datetime.fromisoformat(value).astimezone(dt.timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def metric_value(raw, metric, unit):
    if raw in {"", "—", "–", "-", "N/A", "n/a"}:
        return None
    factor, offset = FIELD_UNITS[metric][unit]
    suffix = re.escape(unit)
    match = re.fullmatch(r"([+-]?\d{1,6}(?:\.\d{1,6})?)(?:\s*°?(" + suffix + r"))?", raw.replace("−", "-"), re.I)
    if not match:
        raise ValueError(f"Published {metric} doesn’t match its declared unit or is not a single value.")
    result = (float(match[1]) + offset) * factor
    upper = {"temperatureC": 80, "precipitationMm": 3000, "precipitationProbabilityPct": 100, "windSpeedKmh": 600}[metric]
    if not (-120 if metric == "temperatureC" else 0) <= result <= upper:
        raise ValueError(f"Published {metric} is out of range.")
    return round(result, 5)


def normalize_name(value):
    return " ".join(value.casefold().split())


def extract(dom, task, recipe, observed_url, now):
    if checked_origin(observed_url) != task["source"]["origin"]:
        raise ValueError("Publisher changed origin.")
    for query in ("[id='challenge-form']", "[id='cf-challenge-running']", "form[action*='captcha']"):
        if dom.matches(None, query, 1):
            raise ValueError("Publisher challenge detected; capture stopped.")
    if recipe.get("publisher") == "weather-com-daily":
        if observed_url != recipe["url"] or checked_origin(observed_url) != "https://weather.com":
            raise ValueError("Use the exact public weather.com daily page.")
        if not dom.matches(None, WEATHER_COM_ROWS, 1):
            raise MissingLayout("Weather.com daily rows have not loaded.")
        return {
            "version": 1, "kind": "published-forecast", "taskId": task["id"], "sourceId": task["source"]["id"],
            "location": task["location"], "observedUrl": observed_url, "capturedAt": now,
            "rows": [], "daily": daily_table(dom, recipe, now),
        }
    heading = selected(dom, None, recipe["location"], True)
    if normalize_name(heading) != normalize_name(recipe.get("locationText", task["location"]["label"])):
        raise ValueError("Published forecast names a different place; capture stopped.")
    rows = dom.matches(None, selector(recipe["rows"]), MAX_ROWS)
    if not rows:
        raise MissingLayout("No forecast rows are rendered.")
    if len(rows) > MAX_ROWS:
        raise ValueError("Too many forecast rows matched the recipe.")
    fields = recipe["fields"]
    if not isinstance(fields, dict) or set(fields) - ({"validAt", "condition"} | set(FIELD_UNITS)) or "validAt" not in fields:
        raise ValueError("Invalid forecast fields in the operator’s recipe.")
    items = []
    for tag in rows:
        row = {"validAt": utc(selected(dom, tag, fields["validAt"], True))}
        for metric, spec in fields.items():
            if metric == "validAt":
                continue
            value = selected(dom, tag, spec)
            if metric == "condition":
                if value:
                    row[metric] = value[:120]
            elif isinstance(spec, dict) and spec.get("unit") in FIELD_UNITS[metric]:
                amount = metric_value(value, metric, spec["unit"])
                if amount is not None:
                    row[metric] = amount
            else:
                raise ValueError(f"A recognized explicit unit is required for {metric}.")
        if len(row) < 2:
            raise ValueError("Empty forecast row; capture stopped.")
        items.append(row)
    if len({row["validAt"] for row in items}) != len(items):
        raise ValueError("Duplicate forecast time; capture stopped.")
    result = {
        "version": 1, "kind": "published-forecast", "taskId": task["id"], "sourceId": task["source"]["id"],
        "location": task["location"], "observedUrl": observed_url, "capturedAt": now, "rows": items,
    }
    if recipe.get("issuedAt"):
        stamp = selected(dom, None, recipe["issuedAt"])
        if stamp:
            result["issuedAt"] = utc(stamp)
    return result


def chromium(url, task, recipe, now):
    from playwright.sync_api import sync_playwright
    origin = checked_origin(url)
    allowed = {origin}
    for resource in recipe.get("resourceOrigins", []):
        if checked_origin(resource) != resource:
            raise ValueError("Render-time origins must be exact public HTTPS origins.")
        allowed.add(resource)
    if len(allowed) > 5:
        raise ValueError("Too many render-time origins.")
    pinned = {site: public_ipv4(urlsplit(site).hostname) for site in allowed}
    with sync_playwright() as pw:
        browser = pw.chromium.launch(
            headless=True, chromium_sandbox=True,
            args=["--host-resolver-rules=MAP * ~NOTFOUND", "--disable-quic", "--no-proxy-server"],
        )
        try:
            ctx = browser.new_context(service_workers="block", accept_downloads=False, viewport={"width": 1440, "height": 920})
            hits = 0

            def restrict(route):
                nonlocal hits
                hits += 1
                request = route.request
                try:
                    allow = (hits <= 120 and request.method == "GET" and request.resource_type in
                             {"document", "script", "stylesheet", "xhr", "fetch"} and
                             checked_origin(request.url) in allowed and
                             (not request.is_navigation_request() or checked_origin(request.url) == origin))
                except ValueError:
                    allow = False
                if allow:
                    try:
                        status, body, hdrs = page_get(request.url, html_only=False, address=pinned[checked_origin(request.url)])
                        useful = {name: hdrs[name] for name in (
                            "content-type", "content-security-policy", "x-content-type-options",
                            "access-control-allow-origin", "cross-origin-resource-policy", "referrer-policy",
                        ) if name in hdrs}
                        if 300 <= status < 400:
                            route.abort()
                        else:
                            route.fulfill(status=status, body=body, headers=useful)
                    except (OSError, ValueError, http.client.HTTPException):
                        route.abort()
                else:
                    route.abort()

            ctx.route("**/*", restrict)
            ctx.route_web_socket("**/*", lambda ws: ws.close())
            page = ctx.new_page()
            response = page.goto(url, wait_until="domcontentloaded", timeout=12_000)
            if response is None or response.status != 200:
                raise ValueError("Chromium did not receive an ordinary public forecast page.")
            page.locator(WEATHER_COM_ROWS if recipe.get("publisher") == "weather-com-daily" else selector(recipe["rows"])).first.wait_for(state="visible", timeout=8000)
            return extract(ChromiumDom(page), task, recipe, page.url, now())
        finally:
            browser.close()


def read_json(path):
    with Path(path).open("rb") as handle:
        body = handle.read(MAX_JSON + 1)
    if len(body) > MAX_JSON:
        raise ValueError("Capture input exceeds its size limit.")
    return json.loads(body)


def timestamp():
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def capture(task, recipe, read=plain_get, render=chromium, now=timestamp):
    source = task["source"]
    if source["kind"] != "published-forecast" or source["mode"] != "browser" or task["version"] != 1:
        raise ValueError("Expected an operator-approved published-forecast connector task.")
    url = source["url"]
    if url != recipe.get("url") or checked_origin(url) != source["origin"]:
        raise ValueError("Task URL does not match the exact URL approved in this recipe.")
    coordinates = recipe["point"]
    if [task["location"]["latitude"], task["location"]["longitude"]] != coordinates:
        raise ValueError("Task point does not match the exact point approved in this recipe.")
    method = recipe.get("method")
    if method not in {"get", "chromium", "get-then-chromium"}:
        raise ValueError("Choose GET, Chromium, or the explicit HTML-to-Chromium fallback.")
    if method != "chromium":
        body, charset = read(url)
        try:
            return extract(Html(body, charset), task, recipe, url, now())
        except MissingLayout:
            if method != "get-then-chromium":
                raise
    return render(url, task, recipe, now)


def main():
    if len(sys.argv) != 3:
        raise ValueError("Pass task.json and result.json as the connector arguments.")
    config = Path.home() / ".config" / "regardless" / "forecast-page-recipes.json"
    task = read_json(sys.argv[1])
    recipes = read_json(config)
    recipe = recipes.get(task["source"]["id"])
    if not isinstance(recipe, dict):
        raise ValueError("No deterministic recipe is configured for this source.")
    result = capture(task, recipe)
    fd = os.open(sys.argv[2], os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "w", encoding="utf-8") as output:
        json.dump(result, output, ensure_ascii=False)


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, KeyError, ImportError, http.client.HTTPException) as error:
        print(f"Forecast capture stopped: {error}", file=sys.stderr)
        sys.exit(1)
