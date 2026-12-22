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
