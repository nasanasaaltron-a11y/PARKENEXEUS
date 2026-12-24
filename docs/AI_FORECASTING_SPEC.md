# PARKENEXEUS — Grounded AI & Occupancy Forecasting Specification

## 1. Explainable Recommendation Engine (`backend/src/recommendations.js`)
- Operates exclusively over **curator-verified, non-demo facilities** (`rankParkingOptions`).
- Factors:
  1. Straight-line geodesic distance (`distanceMeters`, explicitly marked non-routing; no fabricated driving/ETA times).
  2. Verified availability (`state === "known"`, integer `spacesFree`, observed timestamp within 30 min TTL). Unknown/stale states never emit current numbers.
  3. Verified operator & conditions metadata.
- Every ranked result cleanly separates `observed` fields from `forecast: null`.

## 2. Timestamped Occupancy Schema & Forecast Gate (`backend/src/occupancy-ml.js`)
- **Feature/Label Schema (`OCCUPANCY_FEATURE_SCHEMA`):**
  - Required: `facilityId`, canonical UTC `observedAt`, `spacesFree`, `spacesTotal`, `horizonMinutes` (`15 | 30 | 60`), `authorized: true`.
  - Optional (rights-backed ONLY): `isHoliday`, `weatherCode` (`weatherRightsBacked === true`), `trafficIndex` (`trafficRightsBacked === true`).
  - Forbidden: `vehiclePlate`, `userId`, `deviceId`, `phone`, `email`.
- **Baseline & Temporal Holdout Evaluation:**
  - `predictSeasonalPersistence` computes `(q10, q50, q90)` using strictly prior `(dayOfWeekUtc, hourOfDayUtc)` observations (zero future leakage).
  - `evaluateTemporalHoldout` splits chronologically at the frozen `trainedAt` (expanding train / strictly post-training out-of-time test) and computes MAE (`q50`) and empirical `[q10, q90]` interval coverage.
- **Withholding Gate:** Predictions are **withheld** (`status: "withheld"`) unless `rows.length >= 168` (>= 7 days of hourly authorized observations), the authorized span is >= 7 days, cadence is authentic (no duplicate timestamps, <= 6 h gaps, <= 60 min median), frozen model provenance is present, at least 30 post-training holdout samples are evaluated, and `MAE <= 12` with `|coverage - 0.80| <= 0.25`. A withheld horizon contains **no numeric prediction** (baseline and model are `null`).
- **Implemented Forecast Pipeline (`buildOccupancyForecast`).** Per facility and per horizon `15 / 30 / 60`:
  - `baseline`: seasonal-persistence `{ q10, q50, q90, sampleCount }`.
  - `model`: `{ spacesFree: q50, uncertainty: { low: q10, high: q90, level: 0.8, method: 'seasonal persistence empirical q10-q90 (baseline model)' } }`. This is explicitly the **baseline model**; no trained XGBoost quantile artifact exists, so none is claimed.
  - `modelMetadata`: `{ modelId, modelVersion, frozenArtifactSha256 }` only when the holdout gate is ready.
  - `metrics`: holdout `{ mae, intervalCoverage, calibrationError, evaluated }`.
  - `status`: `ready` or `withheld` with an explicit `reason` (no authorized observations, stale latest observation older than 30 min, insufficient rows/span/cadence, missing frozen metadata, insufficient holdout samples, calibration/MAE failure).
- **Authorized and fresh only:** unauthorized rows are dropped before grouping; a facility with none is explicitly withheld. A latest authorized observation older than 30 minutes withholds every horizon rather than extrapolating stale data.
- **Model provenance env:** `PARKENEXEUS_OCCUPANCY_MODEL_METADATA` (JSON `modelId/modelVersion/authorizedDataLicense/frozenArtifactSha256/featureSchemaVersion/trainedAt`; provenance only, no secrets). Absent/invalid metadata keeps forecasts withheld.
- **API:** `POST /api/workflow/operator/occupancy` records an aggregate observation (unchanged). `GET /api/workflow/operator/occupancy?facilityId=...` returns the pipeline output for the authenticated operator's organization (bearer token, org-scoped, no-store). Curator roles are not granted this org-scoped read.
- **XGBoost Quantile Training Plan (`15 / 30 / 60 min`):** Once a Nagpur operator/NMC feed accumulates `>= 168` authorized hourly rows per facility, train gradient-boosted quantile regressors (`alpha = 0.1, 0.5, 0.9`) against the exact `OCCUPANCY_FEATURE_SCHEMA`, benchmarked against `predictSeasonalPersistence` on MAE and pinball/interval calibration. Until then the pipeline stays on the baseline model with the same withholding gate.

## 2b. Before/After Traffic Scenario (NOT ADDED)

A SUMO/traci before/after scenario comparison was evaluated and **not added**: neither SUMO nor the `traci` Python package is available in this environment, and installing external simulation software is out of scope. No simulated-impact feature exists and no measured impact is claimed. If added later it must be labelled `before/after scenario comparison (simulated, not measured)`.

## 3. Future Aggregate-Only Sensor / Camera & Demand Hotspots
- **Edge Privacy Architecture:** Any future camera/loop sensor integration must run aggregation at the edge, emitting **only** `{ facilityId, observedAt, spacesFree, spacesTotal }` counts—never raw video frames, ANPR/license plates, or personal identifiers.
- **Planning Hotspot Analysis:** Demand heatmaps/hotspots may only be aggregated from historical verified occupancy observations (`occupancyRatio`), never inferred from synthetic or unverified map tags.

## 4. Grounded Read-Only Assistant (`backend/src/assistant.js`, `POST /api/assistant`)
- Queries `store.queryFacilities()` directly and cites actual facility IDs, coordinates, verification status, source provenance, and disclaimers. Explicitly discloses `0` verified facilities and `forecastStatus: "withheld"` when real inventory or history is absent.
