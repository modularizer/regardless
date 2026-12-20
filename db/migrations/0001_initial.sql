-- Regardless PostgreSQL schema. Apply once to a new, empty, dedicated database.

-- Durable event/outbox and autonomous work foundation. Apply in a transaction.
CREATE TABLE IF NOT EXISTS agent_runs (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  provider_id text NOT NULL,
  status text NOT NULL CHECK (status IN ('queued','running','waiting-approval','waiting-agent','paused','succeeded','failed','cancelled')),
  sequence bigint NOT NULL DEFAULT 0 CHECK (sequence >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS agent_runs_owner_status_idx ON agent_runs(owner_id,status,updated_at DESC);

CREATE TABLE IF NOT EXISTS domain_events (
  offset_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_id uuid NOT NULL UNIQUE,
  event_type text NOT NULL,
  schema_version integer NOT NULL CHECK (schema_version > 0),
  aggregate_id text NOT NULL,
  aggregate_sequence bigint NOT NULL CHECK (aggregate_sequence > 0),
  owner_id text NOT NULL,
  correlation_id text NOT NULL,
  causation_id text,
  occurred_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  payload jsonb NOT NULL,
  UNIQUE(aggregate_id,aggregate_sequence)
);
CREATE INDEX IF NOT EXISTS domain_events_owner_offset_idx ON domain_events(owner_id,offset_id);
CREATE INDEX IF NOT EXISTS domain_events_type_offset_idx ON domain_events(event_type,offset_id);

CREATE TABLE IF NOT EXISTS event_outbox (
  event_id uuid PRIMARY KEY REFERENCES domain_events(event_id),
  available_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0 CHECK(attempts >= 0),
  claimed_by text,
  claimed_until timestamptz,
  dispatched_at timestamptz,
  last_error text
);
CREATE INDEX IF NOT EXISTS event_outbox_pending_idx ON event_outbox(available_at,claimed_until) WHERE dispatched_at IS NULL;

CREATE TABLE IF NOT EXISTS agent_approvals (
  id uuid PRIMARY KEY,
  run_id uuid NOT NULL REFERENCES agent_runs(id),
  owner_id text NOT NULL,
  operation text NOT NULL,
  input_hash text NOT NULL,
  status text NOT NULL CHECK(status IN ('pending','approved','rejected','expired')),
  expires_at timestamptz NOT NULL,
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS agent_approvals_pending_idx ON agent_approvals(owner_id,expires_at) WHERE status='pending';

CREATE TABLE IF NOT EXISTS automations (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK(version > 0),
  enabled boolean NOT NULL DEFAULT false,
  definition jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS automation_firings (
  automation_id uuid NOT NULL REFERENCES automations(id),
  automation_version integer NOT NULL,
  trigger_key text NOT NULL,
  run_id uuid REFERENCES agent_runs(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(automation_id,automation_version,trigger_key)
);
-- Worker claims must use SELECT ... FOR UPDATE SKIP LOCKED and expire leases.
-- The outbox and domain event must be inserted in the same transaction as the domain mutation.


-- Immutable payloads and capture receipts. No UPDATE or DELETE in application code.
CREATE TABLE IF NOT EXISTS forecast_capture_payloads (
  source_sha256 text PRIMARY KEY CHECK (source_sha256 ~ '^[a-f0-9]{64}$'),
  raw_payload text NOT NULL
);
CREATE TABLE IF NOT EXISTS forecast_captures (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  location_key text NOT NULL,
  source_id text NOT NULL CHECK (source_id IN ('open-meteo')),
  source_sha256 text NOT NULL REFERENCES forecast_capture_payloads(source_sha256),
  forecast_sha256 text NOT NULL CHECK (forecast_sha256 ~ '^[a-f0-9]{64}$'),
  normalization_version integer NOT NULL CHECK (normalization_version > 0),
  retrieved_at timestamptz NOT NULL,
  first_valid_at timestamptz NOT NULL,
  last_valid_at timestamptz NOT NULL CHECK (last_valid_at >= first_valid_at),
  UNIQUE (owner_id, location_key, source_id, retrieved_at)
);
CREATE INDEX IF NOT EXISTS forecast_captures_explore_idx ON forecast_captures (owner_id, location_key, retrieved_at DESC);


-- Authorized webcam snapshots. The image itself is PostgreSQL bytea, not a remote URL.
CREATE TABLE IF NOT EXISTS webcam_images (
  sha256 text PRIMARY KEY CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  mime text NOT NULL CHECK (mime IN ('image/jpeg','image/png')),
  bytes bytea NOT NULL CHECK (octet_length(bytes) BETWEEN 1 AND 3145728),
  width integer NOT NULL CHECK (width BETWEEN 1 AND 4096),
  height integer NOT NULL CHECK (height BETWEEN 1 AND 4096),
  CHECK (width * height <= 8388608)
);

CREATE TABLE IF NOT EXISTS webcam_captures (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  camera_id text NOT NULL CHECK (camera_id ~ '^[a-z0-9][a-z0-9-]{0,47}$'),
  label text NOT NULL CHECK (length(label) BETWEEN 1 AND 100),
  credit text NOT NULL CHECK (length(credit) BETWEEN 1 AND 160),
  latitude double precision NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude double precision NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  acquired_at timestamptz NOT NULL,
  slot bigint NOT NULL,
  source_kind text NOT NULL CHECK (source_kind IN ('https','file')),
  sha256 text NOT NULL REFERENCES webcam_images(sha256),
  UNIQUE (owner_id, camera_id, slot)
);
CREATE INDEX IF NOT EXISTS webcam_captures_day_idx ON webcam_captures(owner_id, acquired_at DESC);


-- Environmental captures stay separate from weather models and observed station readings.
CREATE TABLE IF NOT EXISTS environment_payloads (
  sha256 text PRIMARY KEY CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  body text NOT NULL CHECK (octet_length(body) BETWEEN 1 AND 4000000)
);
CREATE TABLE IF NOT EXISTS environment_captures (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  location_key text NOT NULL,
  source_id text NOT NULL CHECK (source_id IN ('cams-air-quality','nasa-eonet-fires')),
  retrieved_at timestamptz NOT NULL,
  from_date date NOT NULL,
  through_date date NOT NULL CHECK (through_date >= from_date),
  sha256 text NOT NULL REFERENCES environment_payloads(sha256),
  content_sha256 text NOT NULL CHECK (content_sha256 ~ '^[a-f0-9]{64}$'),
  UNIQUE(owner_id, location_key, source_id, retrieved_at)
);
CREATE INDEX IF NOT EXISTS environment_captures_replay_idx
  ON environment_captures(owner_id, location_key, source_id, retrieved_at DESC);


-- Additional archived sources share the append-only environmental receipt store.
ALTER TABLE environment_captures
  DROP CONSTRAINT IF EXISTS environment_captures_source_id_check;
ALTER TABLE environment_captures
  ADD CONSTRAINT environment_captures_source_id_check CHECK (source_id IN (
    'cams-air-quality','nasa-eonet-fires','snow-cover-depth','usgs-river-stage','station-fog','noaa-hail-reports','spc-tornado-reports','noaa-lightning-reports','weather-alerts','usgs-earthquakes'
  ));


-- Owner imports for sources that carry explicit hail measurements or verified storm reports.
CREATE TABLE IF NOT EXISTS storm_observations (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  source text NOT NULL CHECK (length(source) BETWEEN 1 AND 120),
  kind text NOT NULL CHECK (kind IN ('hail-observation','hail-forecast','lightning-strike','tornado-observation')),
  valid_at timestamptz NOT NULL,
  issued_at timestamptz,
  recorded_at timestamptz NOT NULL,
  latitude double precision NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude double precision NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  diameter_mm double precision CHECK (diameter_mm BETWEEN 0 AND 500),
  accumulation_mm double precision CHECK (accumulation_mm BETWEEN 0 AND 3000),
  note text NOT NULL CHECK (length(note) <= 200),
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  CHECK ((kind='hail-forecast') = (issued_at IS NOT NULL)),
  CHECK (issued_at IS NULL OR issued_at <= valid_at),
  CHECK (kind NOT IN ('hail-observation','hail-forecast') OR diameter_mm IS NOT NULL OR accumulation_mm IS NOT NULL),
  UNIQUE(owner_id,digest)
);
CREATE INDEX IF NOT EXISTS storm_observations_time ON storm_observations(owner_id,valid_at DESC);


-- Georeferenced observations and model frames share the validated image byte store.
CREATE TABLE raster_captures (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  product_id text NOT NULL CHECK (product_id ~ '^[a-z0-9][a-z0-9-]{0,47}$'),
  label text NOT NULL CHECK (length(label) BETWEEN 1 AND 100),
  credit text NOT NULL CHECK (length(credit) BETWEEN 1 AND 160),
  kind text NOT NULL CHECK (kind IN ('observation','forecast')),
  valid_at timestamptz NOT NULL,
  issued_at timestamptz,
  retrieved_at timestamptz NOT NULL,
  south double precision NOT NULL CHECK (south BETWEEN -90 AND 90),
  north double precision NOT NULL CHECK (north BETWEEN -90 AND 90 AND north > south),
  west double precision NOT NULL CHECK (west BETWEEN -180 AND 180),
  east double precision NOT NULL CHECK (east BETWEEN -180 AND 180 AND east <> west AND NOT (west = 180 AND east = -180)),
  source_kind text NOT NULL CHECK (source_kind IN ('https','file')),
  sha256 text NOT NULL REFERENCES webcam_images(sha256),
  CHECK ((kind = 'forecast' AND issued_at IS NOT NULL AND issued_at <= valid_at AND issued_at <= retrieved_at)
      OR (kind = 'observation' AND issued_at IS NULL AND valid_at <= retrieved_at))
);
CREATE UNIQUE INDEX raster_frame_identity_idx ON raster_captures
  (owner_id, product_id, kind, valid_at, coalesce(issued_at, '-infinity'::timestamptz), west, south, east, north, sha256);
CREATE INDEX raster_day_idx ON raster_captures(owner_id, valid_at);


-- Owner-authorized copies of issued notices. This is a history, not a warning channel.
CREATE TABLE IF NOT EXISTS alert_notices (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  source text NOT NULL CHECK (length(source) BETWEEN 1 AND 140),
  issuer_id text NOT NULL CHECK (length(issuer_id) BETWEEN 1 AND 150),
  title text NOT NULL CHECK (length(title) BETWEEN 1 AND 180),
  kind text NOT NULL CHECK (kind IN ('weather','evacuation')),
  issued_at timestamptz NOT NULL,
  effective_at timestamptz,
  expires_at timestamptz,
  recorded_at timestamptz NOT NULL,
  areas text[] NOT NULL CHECK (cardinality(areas) BETWEEN 1 AND 25),
  geometry jsonb,
  match_bbox double precision[] CHECK (match_bbox IS NULL OR cardinality(match_bbox)=4),
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  CHECK (geometry IS NOT NULL OR match_bbox IS NOT NULL),
  UNIQUE(owner_id,digest)
);
CREATE INDEX IF NOT EXISTS alert_notices_time ON alert_notices(owner_id,issued_at DESC);


-- Preserve existing text rows; new rows may store their original UTF-8 bytes as gzip.
-- Content hashes and foreign keys are unchanged. Image and raster payloads are not rewritten.
ALTER TABLE forecast_capture_payloads
  ALTER COLUMN raw_payload DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS raw_payload_gzip bytea,
  DROP CONSTRAINT IF EXISTS forecast_capture_payloads_exactly_one_encoding,
  DROP CONSTRAINT IF EXISTS forecast_capture_payloads_gzip_size,
  ADD CONSTRAINT forecast_capture_payloads_exactly_one_encoding
    CHECK (num_nonnulls(raw_payload, raw_payload_gzip) = 1),
  ADD CONSTRAINT forecast_capture_payloads_gzip_size
    CHECK (octet_length(raw_payload_gzip) BETWEEN 20 AND 4000000);

ALTER TABLE environment_payloads
  ALTER COLUMN body DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS body_gzip bytea,
  DROP CONSTRAINT IF EXISTS environment_payloads_exactly_one_encoding,
  DROP CONSTRAINT IF EXISTS environment_payloads_gzip_size,
  ADD CONSTRAINT environment_payloads_exactly_one_encoding
    CHECK (num_nonnulls(body, body_gzip) = 1),
  ADD CONSTRAINT environment_payloads_gzip_size
    CHECK (octet_length(body_gzip) BETWEEN 20 AND 4000000);


-- Separately retain successful checks, including unchanged readings, without cloning payloads.
CREATE TABLE IF NOT EXISTS archive_checks (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  location_key text NOT NULL,
  source_id text NOT NULL,
  checked_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  upstream_retrieved_at timestamptz NOT NULL,
  forecast_capture_id uuid REFERENCES forecast_captures(id),
  environment_capture_id uuid REFERENCES environment_captures(id),
  reused boolean NOT NULL,
  CHECK (num_nonnulls(forecast_capture_id,environment_capture_id)=1)
);
CREATE INDEX IF NOT EXISTS archive_checks_forecast_idx ON archive_checks(forecast_capture_id,checked_at DESC) WHERE forecast_capture_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS archive_checks_env_idx ON archive_checks(environment_capture_id,checked_at DESC) WHERE environment_capture_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS forecast_capture_version_idx ON forecast_captures(owner_id,location_key,source_id,forecast_sha256);
CREATE INDEX IF NOT EXISTS environment_capture_version_idx ON environment_captures(owner_id,location_key,source_id,content_sha256);


-- Owner-local durable jobs. Candidate forecast rows aren't published until accepted.
CREATE TABLE IF NOT EXISTS source_capture_jobs (
  id uuid PRIMARY KEY,
  source_id text NOT NULL,
  source_kind text NOT NULL CHECK (source_kind IN ('published-forecast','webcam')),
  mode text NOT NULL CHECK (mode IN ('browser','automated')),
  policy text NOT NULL CHECK (policy IN ('manual','review','auto')),
  task jsonb NOT NULL,
  requested_at timestamptz NOT NULL,
  location_key text NOT NULL,
  schedule_slot bigint,
  state text NOT NULL CHECK (state IN ('queued','running','review','archived','rejected','failed')),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 3),
  lease_token uuid,
  lease_until timestamptz,
  result jsonb,
  image_id uuid REFERENCES webcam_captures(id),
  message text,
  sequence integer NOT NULL DEFAULT 1,
  UNIQUE (source_id,location_key,schedule_slot),
  CHECK ((state = 'running') = (lease_token IS NOT NULL AND lease_until IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS source_capture_jobs_claim ON source_capture_jobs(mode,state,requested_at);
CREATE TABLE IF NOT EXISTS source_capture_pending_images (
  job_id uuid PRIMARY KEY REFERENCES source_capture_jobs(id) ON DELETE CASCADE,
  sha256 text NOT NULL REFERENCES webcam_images(sha256)
);


ALTER TABLE forecast_captures DROP CONSTRAINT forecast_captures_source_id_check;
ALTER TABLE forecast_captures ADD CONSTRAINT forecast_captures_source_id_check CHECK (source_id IN ('open-meteo', 'weather-gov'));


-- Self-hosted owner's manual observations and forecasts are never official station readings.
CREATE TABLE IF NOT EXISTS personal_weather_entries (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('observation','forecast')),
  location_key text NOT NULL,
  latitude double precision NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude double precision NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  timezone text NOT NULL CHECK (length(timezone) BETWEEN 1 AND 64),
  valid_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  notes text NOT NULL CHECK (length(notes)<=3000),
  activity text NOT NULL DEFAULT '' CHECK (length(activity)<=300),
  clothing text NOT NULL DEFAULT '' CHECK (length(clothing)<=300),
  comfort text CHECK (comfort IN ('cold','just-right','warm')),
  layers_kept_on text NOT NULL DEFAULT '' CHECK (length(layers_kept_on)<=300),
  layers_taken_off text NOT NULL DEFAULT '' CHECK (length(layers_taken_off)<=300),
  layers_added text NOT NULL DEFAULT '' CHECK (length(layers_added)<=300),
  measurements jsonb NOT NULL CHECK (jsonb_typeof(measurements)='object'),
  CHECK (length(notes)>0 OR length(activity)>0 OR length(clothing)>0 OR comfort IS NOT NULL OR layers_kept_on<>'' OR layers_taken_off<>'' OR layers_added<>'' OR measurements<>'{}'::jsonb),
  CHECK (kind='observation' OR (activity='' AND clothing='' AND comfort IS NULL AND layers_kept_on='' AND layers_taken_off='' AND layers_added=''))
);
CREATE INDEX IF NOT EXISTS personal_weather_day_idx ON personal_weather_entries(owner_id,location_key,valid_at DESC);


-- Owner-configured Daikin One Local API connections and read-only snapshots.
CREATE TABLE IF NOT EXISTS local_thermostats (
  id uuid PRIMARY KEY,
  ip inet NOT NULL CHECK (family(ip)=4 AND masklen(ip)=32 AND (ip <<= '10.0.0.0/8' OR ip <<= '172.16.0.0/12' OR ip <<= '192.168.0.0/16')),
  port integer NOT NULL CHECK (port IN (80,8081)),
  label text NOT NULL CHECK (length(label) BETWEEN 1 AND 80),
  brand text NOT NULL,
  model text NOT NULL,
  firmware text NOT NULL,
  UNIQUE(ip,port)
);
CREATE TABLE IF NOT EXISTS local_thermostat_readings (
  id uuid PRIMARY KEY,
  thermostat_id uuid NOT NULL REFERENCES local_thermostats(id),
  observed_at timestamptz NOT NULL,
  temperature_c double precision NOT NULL CHECK (temperature_c BETWEEN -60 AND 90),
  humidity_pct double precision CHECK (humidity_pct BETWEEN 0 AND 100),
  state text NOT NULL
);
CREATE INDEX IF NOT EXISTS local_thermostat_readings_recent ON local_thermostat_readings(thermostat_id,observed_at DESC);


-- Owner-local, read-only Home Assistant sources. Bearer credentials are never stored.
CREATE TABLE IF NOT EXISTS home_assistant_sources (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  ip inet NOT NULL CHECK (family(ip)=4),
  port integer NOT NULL CHECK (port BETWEEN 1 AND 65535),
  protocol text NOT NULL CHECK (protocol IN ('http','https')),
  entity_id text NOT NULL CHECK (entity_id ~ '^sensor\.[a-z0-9_]+$' AND length(entity_id)<=128),
  label text NOT NULL CHECK (length(label) BETWEEN 1 AND 120),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(owner_id,ip,port,protocol,entity_id)
);
CREATE TABLE IF NOT EXISTS home_assistant_readings (
  id uuid PRIMARY KEY,
  source_id uuid NOT NULL REFERENCES home_assistant_sources(id),
  observed_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL,
  value double precision NOT NULL CHECK (value BETWEEN -1e20 AND 1e20),
  unit text CHECK (length(unit)<=40),
  device_class text CHECK (length(device_class)<=60),
  UNIQUE(source_id,observed_at,value,unit,device_class)
);
CREATE INDEX IF NOT EXISTS home_assistant_reading_idx ON home_assistant_readings(source_id,observed_at DESC);


CREATE TABLE IF NOT EXISTS local_sensor_sources (
  id text PRIMARY KEY CHECK (id ~ '^[a-z0-9][a-z0-9-]{0,47}$'),
  label text NOT NULL CHECK(length(label) BETWEEN 1 AND 100),
  placement text NOT NULL CHECK (placement IN ('indoor','outdoor')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS local_sensor_readings (
  source_id text NOT NULL REFERENCES local_sensor_sources(id),
  observed_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  values_json jsonb NOT NULL CHECK (jsonb_typeof(values_json)='object'),
  PRIMARY KEY (source_id,observed_at)
);


-- Private webcam-derived qualitative weather records, not station measurements.
CREATE TABLE IF NOT EXISTS webcam_classifications (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  capture_id uuid NOT NULL REFERENCES webcam_captures(id),
  sha256 text NOT NULL REFERENCES webcam_images(sha256),
  observed_at timestamptz NOT NULL,
  classifier text NOT NULL CHECK(length(classifier) BETWEEN 1 AND 80),
  version text NOT NULL CHECK(length(version) BETWEEN 1 AND 80),
  method text NOT NULL CHECK(method IN ('deterministic','agent')),
  state text NOT NULL CHECK(state IN ('pending','review','recorded','rejected','failed')),
  requested_at timestamptz NOT NULL DEFAULT now(),
  submitted_at timestamptz,
  recorded_at timestamptz,
  result jsonb,
  sequence integer NOT NULL DEFAULT 1 CHECK(sequence BETWEEN 1 AND 3),
  CHECK ((state IN ('review','recorded','rejected')) = (result IS NOT NULL AND submitted_at IS NOT NULL)),
  CHECK ((state='recorded') = (recorded_at IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS webcam_classifications_recorded ON webcam_classifications(owner_id,capture_id,recorded_at DESC) WHERE state='recorded';
CREATE UNIQUE INDEX IF NOT EXISTS webcam_classifications_active ON webcam_classifications(capture_id,classifier,version,method) WHERE state IN ('pending','review','recorded');


-- Explicitly observed daily snowfall; no inference from snow cover/depth or forecasts.
CREATE TABLE IF NOT EXISTS verified_snow_outcomes (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  location_key text NOT NULL,
  timezone text NOT NULL,
  outcome_date date NOT NULL,
  snowed boolean NOT NULL,
  observation_kind text NOT NULL CHECK (observation_kind IN ('measured','observed')),
  observation_source text NOT NULL CHECK (length(observation_source) BETWEEN 1 AND 160),
  notes text NOT NULL CHECK (length(notes) <= 500),
  recorded_at timestamptz NOT NULL,
  UNIQUE(owner_id,location_key,timezone,outcome_date)
);


CREATE TABLE IF NOT EXISTS personal_wardrobe_items (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  label text NOT NULL CHECK(length(label) BETWEEN 1 AND 80),
  garment text NOT NULL CHECK(garment IN ('base','pants','fleece','shell','vest','beanie','gloves','boots','custom')),
  material text NOT NULL DEFAULT '' CHECK(length(material)<=100),
  warmth text CHECK(warmth IN ('light','midweight','warm','very-warm')),
  color text CHECK(color ~ '^#[0-9a-f]{6}$'),
  accent_color text CHECK(accent_color ~ '^#[0-9a-f]{6}$'),
  pattern text NOT NULL DEFAULT 'solid' CHECK(pattern IN ('solid','stripe','stripes','two-tone')),
  cut text CHECK(cut IS NULL OR (cut IN ('short-sleeve','long-sleeve') AND garment='base')),
  notes text NOT NULL DEFAULT '' CHECK(length(notes)<=500),
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS personal_wardrobe_active_label_idx
  ON personal_wardrobe_items(owner_id, garment, lower(label)) WHERE archived_at IS NULL;
ALTER TABLE personal_weather_entries ADD COLUMN IF NOT EXISTS wardrobe jsonb NOT NULL DEFAULT '[]'::jsonb
  CHECK(jsonb_typeof(wardrobe)='array' AND jsonb_array_length(wardrobe)<=16 AND (kind='observation' OR wardrobe='[]'::jsonb));
-- Replacing the old nonempty constraint allows an entry containing only named items.
DO $$
DECLARE old_constraint text;
BEGIN
  SELECT conname INTO old_constraint FROM pg_constraint
    WHERE conrelid='personal_weather_entries'::regclass AND contype='c'
      AND pg_get_constraintdef(oid) LIKE '%length(notes)%OR%length(activity)%'
      AND pg_get_constraintdef(oid) NOT LIKE '%jsonb_array_length(wardrobe)%';
  IF old_constraint IS NOT NULL THEN
    EXECUTE format('ALTER TABLE personal_weather_entries DROP CONSTRAINT %I', old_constraint);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='personal_weather_entries'::regclass AND conname='personal_weather_has_content') THEN
    ALTER TABLE personal_weather_entries ADD CONSTRAINT personal_weather_has_content
      CHECK(length(notes)>0 OR length(activity)>0 OR length(clothing)>0 OR comfort IS NOT NULL
        OR layers_kept_on<>'' OR layers_taken_off<>'' OR layers_added<>'' OR measurements<>'{}'::jsonb OR jsonb_array_length(wardrobe)>0);
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS personal_wardrobe_photos (
  item_id uuid PRIMARY KEY REFERENCES personal_wardrobe_items(id),
  mime text NOT NULL CHECK(mime IN ('image/jpeg','image/png')),
  bytes bytea NOT NULL CHECK(octet_length(bytes) BETWEEN 1 AND 3145728),
  sha256 text NOT NULL CHECK(sha256 ~ '^[0-9a-f]{64}$'),
  width integer NOT NULL CHECK(width BETWEEN 1 AND 4096),
  height integer NOT NULL CHECK(height BETWEEN 1 AND 4096),
  CHECK(width*height<=8388608)
);


-- Optional private snapshots, independent of reusable wardrobe catalog items.
ALTER TABLE personal_weather_entries
  ADD COLUMN hair_length text NOT NULL DEFAULT '' CHECK(length(hair_length)<=80 AND (kind='observation' OR hair_length='')),
  ADD COLUMN facial_hair text NOT NULL DEFAULT '' CHECK(length(facial_hair)<=80 AND (kind='observation' OR facial_hair=''));
ALTER TABLE personal_weather_entries DROP CONSTRAINT personal_weather_has_content;
ALTER TABLE personal_weather_entries ADD CONSTRAINT personal_weather_has_content
  CHECK(length(notes)>0 OR length(activity)>0 OR length(clothing)>0 OR comfort IS NOT NULL
    OR layers_kept_on<>'' OR layers_taken_off<>'' OR layers_added<>'' OR measurements<>'{}'::jsonb
    OR jsonb_array_length(wardrobe)>0 OR hair_length<>'' OR facial_hair<>'');


ALTER TABLE personal_weather_entries
  ADD COLUMN marine jsonb NOT NULL DEFAULT '{}'::jsonb CHECK(jsonb_typeof(marine)='object'),
  ADD COLUMN lake_ice jsonb NOT NULL DEFAULT '{}'::jsonb
    CHECK(jsonb_typeof(lake_ice)='object' AND (kind='observation' OR lake_ice='{}'::jsonb));
ALTER TABLE personal_weather_entries DROP CONSTRAINT personal_weather_has_content;
ALTER TABLE personal_weather_entries ADD CONSTRAINT personal_weather_has_content
  CHECK(length(notes)>0 OR length(activity)>0 OR length(clothing)>0 OR comfort IS NOT NULL
    OR layers_kept_on<>'' OR layers_taken_off<>'' OR layers_added<>'' OR measurements<>'{}'::jsonb
    OR jsonb_array_length(wardrobe)>0 OR hair_length<>'' OR facial_hair<>'' OR marine<>'{}'::jsonb OR lake_ice<>'{}'::jsonb);


-- Optional owner-operated marine history. Exact provider payloads and retrieval receipts are separate.
CREATE TABLE marine_capture_payloads (
  source text NOT NULL CHECK(source IN ('open-meteo-marine','noaa-coops')),
  sha256 text NOT NULL CHECK(sha256 ~ '^[a-f0-9]{64}$'),
  body text CHECK(octet_length(body) BETWEEN 1 AND 4000000),
  body_gzip bytea CHECK(octet_length(body_gzip) BETWEEN 20 AND 4000000),
  PRIMARY KEY (source, sha256),
  CHECK (num_nonnulls(body, body_gzip) = 1)
);

CREATE TABLE marine_capture_receipts (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  source text NOT NULL,
  sha256 text NOT NULL,
  place_key text NOT NULL CHECK(length(place_key) BETWEEN 1 AND 40),
  product text NOT NULL CHECK(product IN ('marine-model','water_level','predictions','water_temperature')),
  kind text NOT NULL CHECK(kind IN ('forecast','observed')),
  query jsonb NOT NULL CHECK(jsonb_typeof(query) = 'object'),
  retrieved_at timestamptz NOT NULL,
  issued_at timestamptz,
  first_valid_at timestamptz NOT NULL,
  last_valid_at timestamptz NOT NULL,
  normalization_version smallint NOT NULL CHECK(normalization_version > 0),
  provenance jsonb NOT NULL CHECK(jsonb_typeof(provenance) = 'object'),
  FOREIGN KEY(source, sha256) REFERENCES marine_capture_payloads(source, sha256),
  UNIQUE (owner_id, source, place_key, product, query, retrieved_at, sha256),
  CHECK (first_valid_at <= last_valid_at),
  CHECK ((source='open-meteo-marine')=(product='marine-model')),
  CHECK ((kind='forecast')=(product IN ('marine-model','predictions')))
);
CREATE INDEX marine_capture_receipts_place_idx
  ON marine_capture_receipts(owner_id, source, place_key, retrieved_at DESC, id DESC);


-- Private reusable numeric metrics. Each weather record keeps its own definition snapshot.
CREATE TABLE personal_custom_metrics (
  owner_id text NOT NULL,
  id uuid NOT NULL,
  label text NOT NULL CHECK (length(btrim(label)) BETWEEN 1 AND 80),
  unit text NOT NULL DEFAULT '' CHECK (length(unit) <= 30),
  description text NOT NULL DEFAULT '' CHECK (length(description) <= 300),
  PRIMARY KEY (owner_id, id)
);
CREATE UNIQUE INDEX personal_custom_metric_name_idx
  ON personal_custom_metrics (owner_id, lower(label), lower(unit));

ALTER TABLE personal_weather_entries
  ADD COLUMN custom_metrics jsonb NOT NULL DEFAULT '[]'::jsonb
  CHECK (jsonb_typeof(custom_metrics) = 'array' AND jsonb_array_length(custom_metrics) <= 32);
ALTER TABLE personal_weather_entries DROP CONSTRAINT personal_weather_has_content;
ALTER TABLE personal_weather_entries ADD CONSTRAINT personal_weather_has_content
  CHECK (length(notes)>0 OR length(activity)>0 OR length(clothing)>0 OR comfort IS NOT NULL
    OR layers_kept_on<>'' OR layers_taken_off<>'' OR layers_added<>'' OR measurements<>'{}'::jsonb
    OR jsonb_array_length(wardrobe)>0 OR hair_length<>'' OR facial_hair<>'' OR marine<>'{}'::jsonb OR lake_ice<>'{}'::jsonb
    OR jsonb_array_length(custom_metrics)>0);


-- Private route geometry is read only for a selected report, not in the default history rows.
CREATE TABLE sports_reports (
  owner_id text NOT NULL,
  id uuid NOT NULL,
  kind text NOT NULL CHECK(kind IN ('condition','grooming')),
  sport text NOT NULL CHECK(length(sport) BETWEEN 1 AND 60),
  occurred_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  payload jsonb NOT NULL CHECK(jsonb_typeof(payload)='object'),
  summary jsonb NOT NULL CHECK(jsonb_typeof(summary)='object' AND NOT summary ? 'segments'),
  PRIMARY KEY(owner_id,id)
);
CREATE INDEX sports_reports_recent_idx ON sports_reports(owner_id, occurred_at DESC, recorded_at DESC);


CREATE TABLE sports_report_photos (
  owner_id text NOT NULL,
  report_id uuid NOT NULL,
  mime text NOT NULL CHECK(mime IN ('image/jpeg','image/png')),
  bytes bytea NOT NULL CHECK(octet_length(bytes) BETWEEN 1 AND 3145728),
  sha256 text NOT NULL CHECK(sha256 ~ '^[a-f0-9]{64}$'),
  width integer NOT NULL CHECK(width BETWEEN 1 AND 4096),
  height integer NOT NULL CHECK(height BETWEEN 1 AND 4096),
  PRIMARY KEY(owner_id,report_id),
  FOREIGN KEY(owner_id,report_id) REFERENCES sports_reports(owner_id,id),
  CHECK(width*height<=8388608)
);


-- This is a private archive for authorized grooming feed exports, not a provider scraper.
CREATE TABLE grooming_feed_payloads (
  sha256 text PRIMARY KEY CHECK(sha256 ~ '^[0-9a-f]{64}$'),
  body text, body_gzip bytea,
  CHECK(num_nonnulls(body,body_gzip)=1)
);
CREATE TABLE grooming_feed_receipts (
  id uuid PRIMARY KEY, source_id text NOT NULL, source_label text NOT NULL, source_area text NOT NULL, source_url text,
  sha256 text NOT NULL REFERENCES grooming_feed_payloads, retrieved_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(source_id,retrieved_at,sha256)
);
CREATE TABLE grooming_feed_revisions (
  id uuid PRIMARY KEY, source_id text NOT NULL, event_id text NOT NULL, fingerprint text NOT NULL,
  occurred_at timestamptz NOT NULL, report jsonb NOT NULL, summary jsonb NOT NULL,
  UNIQUE(source_id,event_id,fingerprint)
);
CREATE TABLE grooming_feed_receipt_events (
  receipt_id uuid NOT NULL REFERENCES grooming_feed_receipts,
  revision_id uuid NOT NULL REFERENCES grooming_feed_revisions,
  PRIMARY KEY(receipt_id,revision_id)
);
CREATE INDEX grooming_feed_source_receipts_idx ON grooming_feed_receipts(source_id,retrieved_at DESC);
CREATE INDEX grooming_feed_revision_checks_idx ON grooming_feed_receipt_events(revision_id,receipt_id);


-- Optional immutable daily ephemerides, never station or observer weather readings.
CREATE TABLE personal_astronomy_days (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  latitude double precision NOT NULL CHECK(latitude BETWEEN -90 AND 90),
  longitude double precision NOT NULL CHECK(longitude BETWEEN -180 AND 180),
  timezone text NOT NULL CHECK(length(timezone) BETWEEN 1 AND 64),
  civil_date date NOT NULL CHECK(civil_date BETWEEN '1900-01-01' AND '2100-12-31'),
  algorithm_version text NOT NULL CHECK(length(algorithm_version) BETWEEN 1 AND 100),
  day jsonb NOT NULL CHECK(jsonb_typeof(day)='object' AND day->>'kind'='calculated'),
  saved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (owner_id, latitude, longitude, timezone, civil_date, algorithm_version)
);


-- Global NOAA SWPC model runs: compressed exact source and a compact searchable grid.
CREATE TABLE aurora_forecast_payloads (
  sha256 text PRIMARY KEY CHECK(sha256 ~ '^[a-f0-9]{64}$'),
  body text,
  body_gzip bytea,
  CHECK(num_nonnulls(body,body_gzip)=1),
  grid bytea NOT NULL CHECK(octet_length(grid)=65160),
  observed_input_at timestamptz NOT NULL,
  valid_at timestamptz NOT NULL,
  CHECK(observed_input_at<=valid_at)
);
CREATE TABLE aurora_forecast_receipts (
  id uuid PRIMARY KEY,
  sha256 text NOT NULL REFERENCES aurora_forecast_payloads,
  retrieved_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE (sha256,retrieved_at)
);
CREATE INDEX aurora_forecast_valid_idx ON aurora_forecast_payloads(valid_at);
CREATE INDEX aurora_forecast_retrieval_idx ON aurora_forecast_receipts(retrieved_at DESC);


-- Owner-reported sky observations are not forecast values, geomagnetic indices, or public reports.
CREATE TABLE personal_aurora_observations (
  owner_id      text NOT NULL,
  id            uuid NOT NULL,
  location_key  text NOT NULL,
  latitude      double precision NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude     double precision NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  timezone      text NOT NULL CHECK (length(timezone) BETWEEN 1 AND 64),
  observed_at   timestamptz NOT NULL,
  recorded_at   timestamptz NOT NULL DEFAULT clock_timestamp(),
  sighting      text NOT NULL CHECK (sighting IN ('seen','not-seen','uncertain')),
  notes         text NOT NULL DEFAULT '' CHECK (length(notes) <= 2000),
  direction     text CHECK (direction IN ('N','NE','E','SE','S','SW','W','NW','overhead')),
  brightness    text CHECK (brightness IN ('faint','moderate','bright')),
  CHECK (observed_at <= recorded_at),
  PRIMARY KEY (owner_id, id)
);
CREATE INDEX personal_aurora_day_idx ON personal_aurora_observations(owner_id, location_key, observed_at DESC);


CREATE TABLE personal_checkins (
  owner_id text NOT NULL,
  id uuid NOT NULL,
  label text NOT NULL CHECK(length(label) BETWEEN 1 AND 160),
  due_at timestamptz NOT NULL,
  first_at timestamptz NOT NULL,
  repeat text CHECK(repeat IN ('daily','weekly')),
  timezone text NOT NULL CHECK(length(timezone) BETWEEN 1 AND 64),
  completed_at timestamptz,
  revision integer NOT NULL DEFAULT 1 CHECK(revision>=1),
  PRIMARY KEY(owner_id,id)
);
CREATE INDEX personal_checkin_due_idx ON personal_checkins(owner_id,due_at) WHERE completed_at IS NULL;


CREATE TABLE agent_registry (
  owner_id text NOT NULL,
  id uuid NOT NULL,
  definition jsonb NOT NULL CHECK(jsonb_typeof(definition)='object'),
  created_at timestamptz NOT NULL,
  approved_at timestamptz,
  PRIMARY KEY(owner_id,id)
);


-- A wake is distinct from acknowledgement. Do not advance recurring due dates here.
CREATE TABLE personal_checkin_wakes (
  owner_id text NOT NULL,
  checkin_id uuid NOT NULL,
  due_at timestamptz NOT NULL,
  woke_at timestamptz NOT NULL,
  event_id uuid NOT NULL UNIQUE REFERENCES domain_events(event_id),
  PRIMARY KEY(owner_id,checkin_id,due_at),
  FOREIGN KEY (owner_id,checkin_id) REFERENCES personal_checkins(owner_id,id) ON DELETE CASCADE
);


CREATE TABLE custom_reports (
  owner_id text NOT NULL,
  id uuid NOT NULL,
  spec jsonb NOT NULL CHECK(jsonb_typeof(spec)='object'),
  responses jsonb NOT NULL CHECK(jsonb_typeof(responses)='object'),
  created_at timestamptz NOT NULL,
  PRIMARY KEY(owner_id,id)
);
CREATE INDEX custom_reports_recent_idx ON custom_reports(owner_id,created_at DESC,id);


-- Local household personas share the instance; all existing personal records remain with the primary profile.
CREATE TABLE household_profiles (
  id text PRIMARY KEY CHECK (id = 'self-hosted' OR id ~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60),
  relationship text NOT NULL CHECK (relationship IN ('self','wife','husband','partner','child','other')),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK ((id = 'self-hosted') = (relationship = 'self'))
);
INSERT INTO household_profiles(id,name,relationship) VALUES ('self-hosted','Me','self');
CREATE UNIQUE INDEX household_name_ci ON household_profiles(lower(name));
CREATE INDEX household_checkins_due_idx ON personal_checkins(due_at,owner_id) WHERE completed_at IS NULL;


-- Explicit opt-in, one Weather.gov hourly target per watch.
CREATE TABLE forecast_change_watches (
  owner_id text NOT NULL REFERENCES household_profiles(id) ON DELETE RESTRICT,
  id uuid PRIMARY KEY,
  location_key text NOT NULL,
  latitude double precision NOT NULL CHECK (latitude BETWEEN -90 AND 90),
  longitude double precision NOT NULL CHECK (longitude BETWEEN -180 AND 180),
  target_at timestamptz NOT NULL,
  threshold_c double precision NOT NULL CHECK (threshold_c BETWEEN 1 AND 20),
  created_at timestamptz NOT NULL,
  stopped_at timestamptz,
  checked_at timestamptz,
  cursor_at timestamptz NOT NULL,
  baseline_capture_id uuid REFERENCES forecast_captures(id),
  baseline_at timestamptz,
  baseline_issued_at timestamptz,
  baseline_value double precision,
  CHECK (num_nonnulls(baseline_capture_id,baseline_at,baseline_value) IN (0,3))
);
CREATE INDEX forecast_change_due_idx
  ON forecast_change_watches(checked_at NULLS FIRST,id) WHERE stopped_at IS NULL;
CREATE INDEX forecast_change_owner_idx ON forecast_change_watches(owner_id,created_at DESC);
CREATE UNIQUE INDEX forecast_change_active_target_idx
  ON forecast_change_watches(owner_id,location_key,target_at) WHERE stopped_at IS NULL;
CREATE TABLE forecast_change_notices (
  id uuid PRIMARY KEY,
  watch_id uuid NOT NULL REFERENCES forecast_change_watches(id),
  owner_id text NOT NULL REFERENCES household_profiles(id) ON DELETE RESTRICT,
  event_id uuid NOT NULL REFERENCES domain_events(event_id),
  capture_id uuid NOT NULL REFERENCES forecast_captures(id),
  previous_capture_id uuid NOT NULL REFERENCES forecast_captures(id),
  target_at timestamptz NOT NULL,
  detected_at timestamptz NOT NULL,
  previous_retrieved_at timestamptz NOT NULL,
  retrieved_at timestamptz NOT NULL,
  previous_issued_at timestamptz,
  issued_at timestamptz,
  previous_c double precision NOT NULL,
  current_c double precision NOT NULL,
  UNIQUE(watch_id,capture_id)
);
CREATE INDEX forecast_change_notices_owner_idx ON forecast_change_notices(owner_id,detected_at DESC,id);


-- Explicit owner-verified full-local-day air-temperature maxima, not model output, spot readings or apparent temperature.
CREATE TABLE IF NOT EXISTS verified_daily_highs (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL,
  location_key text NOT NULL,
  timezone text NOT NULL,
  outcome_date date NOT NULL,
  measured_high_c double precision NOT NULL CHECK(measured_high_c BETWEEN -120 AND 80),
  observation_source text NOT NULL CHECK(length(observation_source) BETWEEN 1 AND 160),
  evidence_ref text NOT NULL CHECK(length(evidence_ref) BETWEEN 1 AND 500),
  window_start timestamptz NOT NULL,
  window_end timestamptz NOT NULL,
  verified_at timestamptz NOT NULL,
  recorded_at timestamptz NOT NULL,
  CHECK(window_start = (outcome_date::timestamp AT TIME ZONE timezone)),
  CHECK(window_end = ((outcome_date+1)::timestamp AT TIME ZONE timezone)),
  CHECK(window_end > window_start AND verified_at >= window_end AND recorded_at >= verified_at),
  UNIQUE(owner_id,location_key,timezone,outcome_date)
);


-- One reviewed ordered trust policy per household profile; no default source is rewarded by storage.
CREATE TABLE forecast_trust_policies (
  owner_id text PRIMARY KEY REFERENCES household_profiles(id),
  revision integer NOT NULL CHECK (revision > 0),
  auto_learn boolean NOT NULL DEFAULT false,
  rules jsonb NOT NULL CHECK (jsonb_typeof(rules) = 'array' AND jsonb_array_length(rules) <= 64),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);


-- A local operator's explicit decision, bound to the selected executable identity.
CREATE TABLE installed_ai_approvals (
  tool_id text PRIMARY KEY CHECK (tool_id IN ('codex', 'claude', 'gemini')),
  fingerprint text NOT NULL CHECK (fingerprint ~ '^[0-9a-f]{64}$'),
  approved boolean NOT NULL,
  revision integer NOT NULL CHECK (revision > 0),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);


-- One self-hosted operator enrollment; no browser cookie token is stored in plaintext.
CREATE TABLE local_browser_admin (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  token_sha256 text NOT NULL CHECK (token_sha256 ~ '^[0-9a-f]{64}$'),
  revision integer NOT NULL CHECK (revision > 0),
  enrolled_at timestamptz NOT NULL DEFAULT clock_timestamp()
);


-- Public evidence references are separate from observations, forecasts and measurements.
CREATE TABLE weather_report_references (
  owner_id text NOT NULL REFERENCES household_profiles(id) ON DELETE CASCADE,
  id text NOT NULL CHECK (id ~ '^[0-9a-f]{64}$'),
  source_id text NOT NULL,
  source_label text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('news','site','social')),
  title text NOT NULL,
  source_url text NOT NULL CHECK (source_url LIKE 'https://%'),
  published_at timestamptz,
  photo_count smallint NOT NULL CHECK (photo_count BETWEEN 0 AND 64),
  saved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(owner_id,id)
);
CREATE INDEX weather_report_references_recent ON weather_report_references(owner_id,saved_at DESC);


-- Profile-owned preferences. The HTTP boundary validates exact catalog IDs and safe static bookmark routes.
CREATE TABLE personal_home_layouts (
  owner_id text PRIMARY KEY REFERENCES household_profiles(id) ON DELETE CASCADE,
  revision integer NOT NULL CHECK (revision BETWEEN 1 AND 2000000000),
  layout jsonb NOT NULL CHECK (
    jsonb_typeof(layout) = 'object'
    AND layout @> '{"version":1}'::jsonb
    AND jsonb_typeof(layout->'widgets') IS NOT DISTINCT FROM 'array'
    AND jsonb_typeof(layout->'shortcuts') IS NOT DISTINCT FROM 'array'
    AND jsonb_typeof(layout->'bookmarks') IS NOT DISTINCT FROM 'array'
    AND octet_length(layout::text) <= 32768
  ),
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);


CREATE TABLE personal_home_assets (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL REFERENCES household_profiles(id) ON DELETE CASCADE,
  mime text NOT NULL CHECK (mime IN ('image/png','image/jpeg','image/svg+xml','image/gif')),
  bytes bytea NOT NULL CHECK (octet_length(bytes) BETWEEN 1 AND 39000),
  digest text NOT NULL CHECK (digest ~ '^[a-f0-9]{64}$'),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(owner_id,mime,digest)
);


-- Browser Web Push subscriptions are secrets. Only private owner-scoped server routes may access them.
CREATE TABLE web_push_subscriptions (
  id uuid PRIMARY KEY,
  owner_id text NOT NULL REFERENCES household_profiles(id) ON DELETE CASCADE,
  endpoint_digest text NOT NULL UNIQUE CHECK (endpoint_digest ~ '^[a-f0-9]{64}$'),
  endpoint text NOT NULL CHECK (length(endpoint) BETWEEN 12 AND 1600),
  p256dh text NOT NULL CHECK (p256dh ~ '^[A-Za-z0-9_-]{87}$'),
  auth text NOT NULL CHECK (auth ~ '^[A-Za-z0-9_-]{22}$'),
  expires_at timestamptz,
  generation uuid NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX web_push_subscriptions_owner_idx ON web_push_subscriptions(owner_id,updated_at DESC);


-- Generic imagery remains unchanged; only explicitly imported, cataloged radar has radar metadata.
ALTER TABLE raster_captures ADD COLUMN radar_metadata jsonb;
ALTER TABLE raster_captures ADD CONSTRAINT raster_radar_metadata_shape CHECK (
  radar_metadata IS NULL OR (
    jsonb_typeof(radar_metadata) = 'object' AND
    radar_metadata ? 'product' AND radar_metadata->>'product' = product_id AND
    ((product_id = 'nexrad-base-reflectivity' AND kind = 'observation') OR
     (product_id = 'hrrr-composite-reflectivity' AND kind = 'forecast'))
  )
);


-- Profile-scoped read models and evidence projections

-- Read models: no account credentials, profile names, bookmark text, report titles or source URLs.
-- The application must always constrain owner_id to the authorized active household profile.
CREATE VIEW home_layout_preferences WITH (security_invoker = true) AS
SELECT p.id AS owner_id,
       COALESCE(l.revision, 0) AS revision,
       1 AS version,
       COALESCE(l.layout -> 'widgets', '[]'::jsonb) AS widgets,
       COALESCE(l.layout -> 'shortcuts', '[]'::jsonb) AS shortcuts
FROM household_profiles AS p
LEFT JOIN personal_home_layouts AS l ON l.owner_id = p.id;
COMMENT ON VIEW home_layout_preferences IS
  'Effective home slots for one owner. Private bookmark text and artwork are joined only by owner-scoped consumers.';

CREATE VIEW saved_public_weather_report_evidence WITH (security_invoker = true) AS
SELECT p.id AS owner_id, recent.id, recent.kind, recent.published_at, recent.photo_count, recent.saved_at,
       'unverified'::text AS trust
FROM household_profiles AS p
CROSS JOIN LATERAL (
  SELECT r.id, r.kind, r.published_at, r.photo_count, r.saved_at
  FROM weather_report_references AS r
  WHERE r.owner_id = p.id
  ORDER BY r.saved_at DESC, r.id
  LIMIT 40
) AS recent;
COMMENT ON VIEW saved_public_weather_report_evidence IS
  'Latest 40 public report references per owner, always unverified and never measurements.';

-- Schema baseline marker; repeated setup checks it instead of replaying DDL.
CREATE TABLE regardless_schema_baseline (
  version integer PRIMARY KEY CHECK (version = 1)
);
INSERT INTO regardless_schema_baseline(version) VALUES(1);

CREATE VIEW profile_push_subscription_summary WITH (security_invoker = true) AS
SELECT owner_id, count(*)::integer AS count
FROM web_push_subscriptions
WHERE expires_at IS NULL OR expires_at > clock_timestamp()
GROUP BY owner_id;
COMMENT ON VIEW profile_push_subscription_summary IS
  'Active device count per household profile; excludes push endpoints and keys.';

-- Archive read models: receipts are not new forecast versions; raster metadata is not image bytes.
CREATE VIEW forecast_version_receipts WITH (security_invoker = true) AS
SELECT k.id, v.id AS version_id, v.owner_id, v.location_key, v.source_id,
       v.first_valid_at, v.last_valid_at, k.checked_at, k.upstream_retrieved_at AS fetched_at,
       v.retrieved_at AS source_at, k.reused
FROM forecast_captures v JOIN archive_checks k ON k.forecast_capture_id = v.id
UNION ALL
SELECT v.id, v.id, v.owner_id, v.location_key, v.source_id, v.first_valid_at,
       v.last_valid_at, v.retrieved_at, v.retrieved_at, v.retrieved_at, false
FROM forecast_captures v WHERE NOT EXISTS (SELECT 1 FROM archive_checks k WHERE k.forecast_capture_id = v.id);

CREATE VIEW forecast_version_payloads WITH (security_invoker = true) AS
SELECT c.id, c.owner_id, c.location_key, c.source_id, c.retrieved_at,
       c.first_valid_at, c.last_valid_at, c.normalization_version, p.raw_payload, p.raw_payload_gzip
FROM forecast_captures c JOIN forecast_capture_payloads p USING (source_sha256);

-- Filter first, rank second: later snapshots outside the requested window cannot hide valid ones.
CREATE FUNCTION archived_forecast_versions(
  archive_owner text, place text, valid_from timestamptz, valid_through timestamptz,
  checked_through timestamptz, checked_from timestamptz, per_source_limit integer
) RETURNS TABLE (id uuid, source_id text, retrieved_at timestamptz, raw_payload text, raw_payload_gzip bytea)
LANGUAGE sql STABLE SECURITY INVOKER AS $$
  WITH ranked AS (
    SELECT c.id, c.source_id, c.retrieved_at,
      row_number() OVER (PARTITION BY c.source_id ORDER BY c.retrieved_at DESC, c.id DESC) AS rank
    FROM forecast_captures c
    WHERE c.owner_id = archive_owner AND c.location_key = place AND c.normalization_version = 1
      AND c.source_id IN ('open-meteo', 'weather-gov')
      AND c.first_valid_at <= valid_through AND c.last_valid_at >= valid_from
      AND c.retrieved_at <= checked_through AND (checked_from IS NULL OR c.retrieved_at >= checked_from)
  )
  SELECT r.id, r.source_id, r.retrieved_at, p.raw_payload, p.raw_payload_gzip
  FROM ranked r JOIN forecast_version_payloads p ON p.id = r.id
  WHERE r.rank <= per_source_limit;
$$;

CREATE VIEW raster_frame_catalog WITH (security_invoker = true) AS
SELECT c.id, c.owner_id, c.product_id, c.label, c.credit, c.kind, c.valid_at, c.issued_at,
       c.retrieved_at, c.west, c.south, c.east, c.north, i.width, i.height, c.radar_metadata
FROM raster_captures c JOIN webcam_images i USING (sha256);

-- BEGIN PROVIDER RESPONSE ARCHIVE
CREATE TABLE provider_response_payloads (
  sha256 text PRIMARY KEY CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  bytes_gzip bytea NOT NULL,
  original_bytes integer NOT NULL CHECK (original_bytes BETWEEN 0 AND 4194304)
);
CREATE TABLE provider_response_receipts (
  id uuid PRIMARY KEY,
  request_key text NOT NULL CHECK (request_key ~ '^[a-f0-9]{64}$'),
  provider_url text NOT NULL CHECK (length(provider_url) BETWEEN 1 AND 4096),
  retrieved_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL CHECK (expires_at >= retrieved_at),
  status integer NOT NULL CHECK (status BETWEEN 200 AND 299),
  content_type text,
  payload_sha256 text NOT NULL REFERENCES provider_response_payloads(sha256)
);
CREATE INDEX provider_response_latest ON provider_response_receipts(request_key, retrieved_at DESC, id DESC);
CREATE VIEW archived_provider_responses AS
  SELECT r.id, r.request_key, r.provider_url, r.retrieved_at, r.expires_at, r.status, r.content_type,
    p.sha256, p.bytes_gzip, p.original_bytes
  FROM provider_response_receipts r JOIN provider_response_payloads p ON p.sha256=r.payload_sha256;
-- END PROVIDER RESPONSE ARCHIVE

-- BEGIN BROWSER WEATHER SYNC
CREATE TABLE browser_weather_captures (
  id uuid PRIMARY KEY,
  metadata jsonb NOT NULL,
  payload_sha256 text NOT NULL REFERENCES provider_response_payloads(sha256),
  compressed_bytes integer NOT NULL CHECK (compressed_bytes BETWEEN 0 AND 4200000)
);
-- END BROWSER WEATHER SYNC

-- BEGIN PERSONAL CALENDAR EVENTS
CREATE TABLE IF NOT EXISTS personal_calendar_events (
  owner_id text NOT NULL REFERENCES household_profiles(id),
  id uuid NOT NULL,
  starts_at timestamptz NOT NULL,
  event jsonb NOT NULL CHECK (jsonb_typeof(event) = 'object'),
  PRIMARY KEY (owner_id, id)
);
CREATE INDEX IF NOT EXISTS personal_calendar_events_upcoming_idx
  ON personal_calendar_events (owner_id, starts_at, id) WHERE NOT (event ? 'repeat');
CREATE INDEX IF NOT EXISTS personal_calendar_events_recurring_idx
  ON personal_calendar_events (owner_id) WHERE event ? 'repeat';
-- END PERSONAL CALENDAR EVENTS


-- Index existing immutable provider receipts by request parameters excluding the date interval.
-- Full request-key verification and actual payload coverage are checked before use.
CREATE OR REPLACE FUNCTION weather_archive_range_shape(provider text)
RETURNS text LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE AS $$
  SELECT split_part(provider, '?', 1) || '?' || COALESCE((
    SELECT string_agg(normalized, '&' ORDER BY normalized COLLATE "C")
    FROM (
      SELECT CASE WHEN split_part(part, '=', 1) IN ('daily', 'hourly')
        THEN split_part(part, '=', 1) || '=' ELSE part END AS normalized
      FROM regexp_split_to_table(split_part(provider, '?', 2), '&') AS p(part)
      WHERE split_part(part, '=', 1) NOT IN ('start_date', 'end_date')
    ) AS parts
  ), '')
$$;

CREATE INDEX IF NOT EXISTS provider_response_range_shape
  ON provider_response_receipts (md5(weather_archive_range_shape(provider_url)), retrieved_at DESC)
  WHERE status = 200 AND (
    provider_url LIKE 'https://archive-api.open-meteo.com/v1/archive?%'
    OR provider_url LIKE 'https://previous-runs-api.open-meteo.com/v1/forecast?%'
  );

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

-- Rebuildable per-value index. Keep original response bytes and receipt times.
CREATE TABLE IF NOT EXISTS weather_archive_index_batches (
  archive_kind text NOT NULL CHECK (archive_kind IN ('provider','forecast')),
  context_key text NOT NULL, payload_hash text NOT NULL, parser_version smallint NOT NULL,
  provider text NOT NULL, state text NOT NULL CHECK (state IN ('indexed','empty','unsupported','failed')),
  value_count integer NOT NULL CHECK (value_count >= 0),
  indexed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (archive_kind,context_key,payload_hash,parser_version)
);
CREATE TABLE IF NOT EXISTS weather_archive_values (
  archive_kind text NOT NULL, context_key text NOT NULL, payload_hash text NOT NULL, parser_version smallint NOT NULL,
  ordinal integer NOT NULL, kind text NOT NULL CHECK (kind IN ('observed','forecast','estimate')),
  subject text NOT NULL, metric text NOT NULL, unit text,
  numeric_value double precision, text_value text, boolean_value boolean,
  -- Wall-clock times with unknown UTC offsets are not stamped as UTC.
  valid_time_text text NOT NULL, valid_day date NOT NULL, valid_at timestamptz, timezone text,
  issued_at timestamptz, model text, lead_days smallint,
  grain text NOT NULL CHECK (grain IN ('hourly','daily','instant')),
  CHECK (num_nonnulls(numeric_value,text_value,boolean_value)=1),
  PRIMARY KEY (archive_kind,context_key,payload_hash,parser_version,ordinal),
  FOREIGN KEY (archive_kind,context_key,payload_hash,parser_version)
    REFERENCES weather_archive_index_batches ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS weather_archive_values_subject_date ON weather_archive_values (subject,kind,metric,valid_day);
CREATE INDEX IF NOT EXISTS weather_archive_values_subject_hour ON weather_archive_values (subject,metric,valid_at) WHERE valid_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS weather_archive_values_threshold ON weather_archive_values (subject,kind,metric,numeric_value,valid_day)
  WHERE numeric_value IS NOT NULL;

CREATE OR REPLACE VIEW weather_structured_archive_progress WITH (security_invoker = true) AS
SELECT provider,state, count(*) AS payloads,sum(value_count) AS readings
FROM weather_archive_index_batches WHERE parser_version=1 GROUP BY provider,state;

CREATE OR REPLACE VIEW weather_structured_archive_receipts WITH (security_invoker = true) AS
SELECT b.archive_kind,b.context_key,b.payload_hash,b.parser_version,b.provider,b.state,r.id,r.retrieved_at
FROM weather_archive_index_batches b JOIN provider_response_receipts r
  ON b.archive_kind='provider' AND b.context_key=r.request_key AND b.payload_hash=r.payload_sha256
WHERE b.parser_version=1
UNION ALL
SELECT b.archive_kind,b.context_key,b.payload_hash,b.parser_version,b.provider,b.state,f.id,f.retrieved_at
FROM weather_archive_index_batches b JOIN forecast_captures f
  ON b.archive_kind='forecast' AND b.context_key=f.owner_id||'/'||f.location_key||'/'||f.source_id AND b.payload_hash=f.source_sha256
WHERE b.parser_version=1;

CREATE OR REPLACE FUNCTION notify_structured_weather_archive() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('regardless_weather_archive_saved', '');
  RETURN NULL;
END
$$;
CREATE OR REPLACE TRIGGER structured_weather_provider_saved
AFTER INSERT ON provider_response_receipts FOR EACH STATEMENT EXECUTE FUNCTION notify_structured_weather_archive();
CREATE OR REPLACE TRIGGER structured_weather_forecast_saved
AFTER INSERT ON forecast_captures FOR EACH STATEMENT EXECUTE FUNCTION notify_structured_weather_archive();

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

-- Derived, disposable homepage read model. Provider receipts remain authoritative.
CREATE TABLE IF NOT EXISTS public.home_weather_snapshot_rows (
  cache_key text PRIMARY KEY,
  payload jsonb NOT NULL,
  materialized_at timestamptz NOT NULL,
  fresh_until timestamptz NOT NULL,
  discard_after timestamptz NOT NULL,
  CHECK (fresh_until <= discard_after),
  CHECK (jsonb_typeof(payload) = 'object')
);
CREATE INDEX IF NOT EXISTS home_weather_snapshot_age ON public.home_weather_snapshot_rows (materialized_at DESC,cache_key);
CREATE MATERIALIZED VIEW IF NOT EXISTS public.home_weather_snapshots AS
  SELECT cache_key,payload,materialized_at,fresh_until,discard_after
  FROM public.home_weather_snapshot_rows;
CREATE UNIQUE INDEX IF NOT EXISTS home_weather_snapshots_key ON public.home_weather_snapshots (cache_key);
