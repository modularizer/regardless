-- A retrieved forecast is not an observation or a model run with a known issue time.
CREATE TABLE surf_series (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  dataset text NOT NULL CHECK (dataset IN ('offshore','atmosphere','tide','beach-break','buoy')),
  site_key text NOT NULL,
  source text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('offshore-model','weather-model','tide-prediction','beach-break','observation')),
  latitude double precision NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude double precision NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  station_name text,
  station_id text,
  datum text CHECK (datum IN ('MSL','MLLW')),
  issued_at timestamptz,
  receipt_id uuid NOT NULL REFERENCES provider_response_receipts(id),
  UNIQUE(dataset,site_key,receipt_id)
);
CREATE INDEX surf_series_latest ON surf_series(dataset,site_key,id DESC);
CREATE TABLE surf_readings (
  series_id bigint NOT NULL REFERENCES surf_series(id) ON DELETE CASCADE,
  valid_at timestamptz NOT NULL,
  wave_height_m real,
  wave_period_s real,
  wave_direction_deg real,
  swell_height_m real,
  swell_period_s real,
  swell_direction_deg real,
  wind_wave_height_m real,
  sea_surface_temperature_c real,
  sea_level_msl_m real,
  air_temperature_c real,
  wind_speed_ms real,
  wind_direction_deg real,
  gust_ms real,
  tide_height_m real,
  tide_stage text CHECK (tide_stage IN ('high','low')),
  break_min_m real,
  break_max_m real,
  PRIMARY KEY(series_id,valid_at),
  CHECK (break_max_m IS NULL OR break_min_m IS NULL OR break_max_m >= break_min_m)
);
CREATE INDEX surf_wave_threshold ON surf_readings(wave_height_m,valid_at) WHERE wave_height_m IS NOT NULL;
CREATE INDEX surf_tide_at ON surf_readings(valid_at,tide_stage) WHERE tide_stage IS NOT NULL;
CREATE VIEW surf_readings_with_provenance WITH (security_invoker=true) AS
SELECT s.dataset,s.site_key,s.source,s.kind,s.latitude,s.longitude,s.station_name,s.station_id,s.datum,s.issued_at,
       p.retrieved_at,p.provider_url,s.receipt_id,r.*
FROM surf_series s JOIN provider_response_receipts p ON p.id=s.receipt_id JOIN surf_readings r ON r.series_id=s.id;

-- Quality and visibility are samples of particular properties, not a surf forecast or safety verdict.
CREATE TABLE surf_water_samples (
  provider text NOT NULL,
  station_id text NOT NULL,
  sample_id text NOT NULL,
  sampled_day date NOT NULL,
  sampled_at timestamptz,
  metric text NOT NULL,
  unit text,
  value double precision,
  qualifier text,
  receipt_id uuid NOT NULL REFERENCES provider_response_receipts(id),
  PRIMARY KEY(provider,station_id,sample_id,metric,receipt_id),
  CHECK (value IS NOT NULL OR qualifier IS NOT NULL)
);
CREATE INDEX surf_water_samples_by_station ON surf_water_samples(station_id,metric,sampled_day DESC);
CREATE TABLE surf_water_batches (
  receipt_id uuid PRIMARY KEY REFERENCES provider_response_receipts(id),
  indexed_at timestamptz NOT NULL DEFAULT now()
);
