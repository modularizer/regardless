/** Live browser compatibility probe. This deliberately uses readable CORS requests, never opaque mode. */
const endpoints = {
  "Open-Meteo forecast": "https://api.open-meteo.com/v1/forecast?latitude=52.52&longitude=13.41&forecast_days=1&current=temperature_2m",
  "Open-Meteo prior runs": "https://previous-runs-api.open-meteo.com/v1/forecast?latitude=52.52&longitude=13.41&forecast_days=1&hourly=temperature_2m_previous_day1",
  "Open-Meteo ERA5": "https://archive-api.open-meteo.com/v1/archive?latitude=52.52&longitude=13.41&start_date=2024-01-01&end_date=2024-01-01&daily=temperature_2m_max&timezone=UTC",
  "Open-Meteo city search": "https://geocoding-api.open-meteo.com/v1/search?name=Chicago&count=1&language=en&format=json",
  "USGS terrain": "https://epqs.nationalmap.gov/v1/json?x=-87.6298&y=41.8781&wkid=4326&units=Meters&includeDate=False",
  "NWS weather": "https://api.weather.gov/points/41.8781,-87.6298",
  "Iowa Mesonet observations": "https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py?station=ORD&data=tmpc&year1=2024&month1=1&day1=1&year2=2024&month2=1&day2=2&tz=Etc%2FUTC&format=onlycomma",
  "NOAA aviation stations": "https://aviationweather.gov/api/data/stationinfo?ids=KORD&format=json",
  "US Census address search": "https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?address=1600%20Pennsylvania%20Ave%20NW%20Washington%20DC&benchmark=Public_AR_Current&format=json",
};

export async function probeProviderCors() {
  return Promise.all(Object.entries(endpoints).map(async ([provider, url]) => {
    try {
      const response = await fetch(url, { credentials: "omit", mode: "cors", signal: AbortSignal.timeout(9000), redirect: "error" });
      if (!response.ok) return { provider, state: `Readable HTTP ${response.status}; provider request failed` };
      const text = await response.text();
      if (!text.trim()) return { provider, state: "Readable response, but empty" };
      return { provider, state: `Readable HTTP ${response.status}; browser access works` };
    } catch (error) {
      // Browsers intentionally make blocked CORS indistinguishable from many network errors.
      return { provider, state: error instanceof Error && error.name === "TimeoutError"
        ? "Timed out; browser access unverified"
        : "Browser could not read this response (CORS, network, or redirect)" };
    }
  }));
}

const button = document.querySelector<HTMLButtonElement>("#run-provider-check");
const results = document.getElementById("provider-check-results");
button?.addEventListener("click", async () => {
  if (!results) return;
  button.disabled = true;
  results.textContent = "Checking…";
  try {
    const rows = await probeProviderCors();
    results.replaceChildren(...rows.map(({ provider, state }) => {
      const item = document.createElement("li");
      item.textContent = `${provider}: ${state}`;
      return item;
    }));
  } finally {
    button.disabled = false;
  }
});

