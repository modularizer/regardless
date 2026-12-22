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
