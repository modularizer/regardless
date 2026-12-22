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
