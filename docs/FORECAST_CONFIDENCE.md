# Forecast blends, source trust, and confidence

Ask **“Show the blended forecast and its confidence.”** The view shows a weighted daily high, contributing source values, their weights, and the source range. An apparent-temperature blend is separate. Missing or incomplete daily forecasts are excluded, not treated as zero. Source disagreement is **not** an accuracy score or a probability, and related models are not independent votes.

## Configure trust

Ask **“Show forecast trust rules”**, **“Trust GFS twice as much in winter”**, or **“Learn forecast trust from history.”** Review the draft, then say **save**. No settings change during preview. There is also a local profile-scoped JSON contract: GET `/forecastTrustPolicy`, POST `/draftForecastTrustPolicy` to validate, and POST `/saveForecastTrustPolicy` with `X-Regardless-Local: 1` and the same revision to confirm. Use the JSON recipes through a trusted local client, not a public tunnel. Ask can also take short recipes as `Configure forecast trust: [ … ]`.

```json
{
  "revision": 0,
  "rules": [
    {
      "id": "cold-short-lead-gfs",
      "source": "gfs_seamless",
      "weight": 2,
      "when": {
        "all": [
          {"metric": "temperature"},
          {"leadDays": {"max": 2}},
          {"any": [{"season": "DJF"}, {"consensusC": {"max": 0}}]}
        ]
      }
    },
    {"id": "winter-long-lead-ifs", "source": "ecmwf_ifs025", "weight": 1.5,
      "when": {"all": [{"season": "DJF"}, {"leadDays": {"min": 3}}]}}
  ],
  "autoLearn": false
}
```

Rules are evaluated independently for each source, **first matching rule wins**. No match uses weight 1. Use zero to exclude a source. Weights are relative, not confidence percentages. `consensusC` is the unweighted mean of at least two available sources; a missing condition does not match. Seasons use conventional month groups, not a hemisphere-dependent definition of local winter. Conditions support nested `all`/`any`, metric, day lead, calendar month groups, and consensus temperature bounds.

## Learn and verify

A trusted agent can propose a declarative policy and run **`backtest_forecast_trust`** through MCP or the agent tools endpoint. It reads saved vintages and verified outcomes, reports paired error versus equal weights where a proposed policy actually changes the forecast, and **does not activate the rules**. A human or explicitly authorized local client reviews and applies them. Repeated testing on the same dates is exploratory, not independent validation.

With **automatic weighting** enabled and no custom rules active, the app recomputes an error-weighted candidate as fresh verified comparisons accumulate. It learns from earlier days, shrinks toward equal weights, then checks one candidate on newer dates. If it does not clearly improve over equal weights, it stays with equal weights. Accuracy estimates for the chosen policy use a later, independent group when enough verified data exists. This does not start a background agent or install a schedule.

The observed-error estimate is an **80% target prediction interval**, not a guarantee. The app compares the same exact place, local day, lead and contributing policy against real saved forecasts and explicitly verified local daily highs; it holds back newer days and shows their observed coverage. Too little evidence or poor holdout coverage produces no interval. No reliable feels-like verification archive is assumed. See [verified daily high intake](FORECAST_DAILY_HIGH_CALIBRATION.md) for the local import mechanism and evidence requirements. Existing raw source range is always labeled separately. ECMWF's [forecast verification guide](https://www.ecmwf.int/sites/default/files/elibrary/092024/81582-evaluation-of-ecmwf-forecasts.pdf) discusses why spread alone is insufficient to establish calibration.

Complete [the initial database setup](LOCAL_ARCHIVE.md) first. The app learns from records actually present in the local archive, not from reconstructed forecasts, demo observations, or a synthetic backfill.
