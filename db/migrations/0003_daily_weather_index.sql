-- Derived, replaceable daily readings. The raw provider receipts remain immutable.
CREATE TABLE IF NOT EXISTS weather_day_blocks (
  place_key text NOT NULL, series text NOT NULL, first_day date NOT NULL,
  through_day date NOT NULL, checked_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz,
  CHECK (first_day <= through_day),
  PRIMARY KEY (place_key, series, first_day)
);

CREATE TABLE IF NOT EXISTS weather_day_readings (
  place_key text NOT NULL, series text NOT NULL, first_day date NOT NULL,
  ordinal integer NOT NULL, date date NOT NULL, reading jsonb NOT NULL,
  snowfall_cm double precision GENERATED ALWAYS AS ((reading->>'snowfallCm')::double precision) STORED,
  rain_mm double precision GENERATED ALWAYS AS ((reading->>'rainMm')::double precision) STORED,
  precipitation_mm double precision GENERATED ALWAYS AS ((reading->>'precipitationMm')::double precision) STORED,
  high_c double precision GENERATED ALWAYS AS ((reading->>'high')::double precision) STORED,
  low_c double precision GENERATED ALWAYS AS ((reading->>'low')::double precision) STORED,
  wind_kmh double precision GENERATED ALWAYS AS ((reading->>'windKmh')::double precision) STORED,
  gust_kmh double precision GENERATED ALWAYS AS ((reading->>'gustKmh')::double precision) STORED,
  PRIMARY KEY (place_key, series, first_day, ordinal),
  FOREIGN KEY (place_key, series, first_day) REFERENCES weather_day_blocks ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS weather_day_search ON weather_day_readings (place_key, series, date DESC);
CREATE INDEX IF NOT EXISTS weather_day_snow_search ON weather_day_readings (place_key, series, snowfall_cm, date DESC)
  WHERE snowfall_cm IS NOT NULL;
CREATE INDEX IF NOT EXISTS weather_day_rain_search ON weather_day_readings (place_key, series, rain_mm, date DESC)
  WHERE rain_mm IS NOT NULL;
CREATE INDEX IF NOT EXISTS weather_day_precip_search ON weather_day_readings (place_key, series, precipitation_mm, date DESC)
  WHERE precipitation_mm IS NOT NULL;
CREATE INDEX IF NOT EXISTS weather_day_high_search ON weather_day_readings (place_key, series, high_c, date DESC)
  WHERE high_c IS NOT NULL;
CREATE INDEX IF NOT EXISTS weather_day_low_search ON weather_day_readings (place_key, series, low_c, date DESC)
  WHERE low_c IS NOT NULL;
CREATE INDEX IF NOT EXISTS weather_day_wind_search ON weather_day_readings (place_key, series, wind_kmh, date DESC)
  WHERE wind_kmh IS NOT NULL;
CREATE INDEX IF NOT EXISTS weather_day_gust_search ON weather_day_readings (place_key, series, gust_kmh, date DESC)
  WHERE gust_kmh IS NOT NULL;

CREATE OR REPLACE VIEW weather_daily_history WITH (security_invoker = true) AS
SELECT r.place_key, r.series, r.date, r.reading->>'kind' AS kind, r.reading->>'source' AS source,
  r.reading->>'reportKind' AS report_kind, r.snowfall_cm, r.rain_mm, r.precipitation_mm,
  r.high_c, r.low_c, r.wind_kmh, r.gust_kmh, b.checked_at, b.through_day
FROM weather_day_readings r JOIN weather_day_blocks b USING (place_key, series, first_day);
