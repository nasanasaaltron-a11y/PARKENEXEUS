// Timestamped occupancy feature/label schema, seasonal naive persistence baseline,
// temporal holdout evaluation (MAE & calibration), and strict forecast qualification gate.
// Forecasts remain withheld unless authorized history span, model/version metadata,
// and temporal holdout evidence ALL qualify.

import { isCanonicalUtcTimestamp, isNonEmptyString, isPlainObject } from './ingest.js';

export const SUPPORTED_HORIZONS_MINUTES = [15, 30, 60];
export const MIN_AUTHORIZED_HISTORY_ROWS = 168;
export const MIN_AUTHORIZED_SPAN_MS = 167 * 3600 * 1000;
export const MIN_HOLDOUT_EVALUATED = 30;
export const MAX_ALLOWED_CALIBRATION_ERROR = 0.25;
export const MAX_ALLOWED_MAE = 12;

export const OCCUPANCY_FEATURE_SCHEMA = {
  version: '1.0',
  required: ['facilityId', 'observedAt', 'spacesFree', 'spacesTotal', 'horizonMinutes', 'authorized'],
  optionalRightsBacked: ['isHoliday', 'weatherCode', 'trafficIndex'],
  forbiddenPersonalData: ['vehiclePlate', 'userId', 'deviceId', 'phone', 'email'],
};

export function buildFeatureRow(obs, horizonMinutes = 15) {
  if (!isPlainObject(obs) || obs.authorized !== true) return null;
  if (!isNonEmptyString(obs.facilityId) || !isCanonicalUtcTimestamp(obs.observedAt)) return null;
  if (!SUPPORTED_HORIZONS_MINUTES.includes(horizonMinutes)) return null;
  if (!Number.isSafeInteger(obs.spacesFree) || obs.spacesFree < 0) return null;
  if (!Number.isSafeInteger(obs.spacesTotal) || obs.spacesTotal <= 0 || obs.spacesFree > obs.spacesTotal) {
    return null;
  }

  const dt = new Date(obs.observedAt);
  const occupied = obs.spacesTotal - obs.spacesFree;
  const occupancyRatio = Number((occupied / obs.spacesTotal).toFixed(4));

  return {
    facilityId: obs.facilityId,
    observedAt: obs.observedAt,
    observedMs: dt.getTime(),
    horizonMinutes,
    hourOfDayUtc: dt.getUTCHours(),
    dayOfWeekUtc: dt.getUTCDay(),
    isHoliday: typeof obs.isHoliday === 'boolean' ? obs.isHoliday : null,
    weatherCode:
      obs.weatherRightsBacked === true && isNonEmptyString(obs.weatherCode)
        ? obs.weatherCode
        : null,
    trafficIndex:
      obs.trafficRightsBacked === true && Number.isFinite(obs.trafficIndex)
        ? obs.trafficIndex
        : null,
    targetSpacesFree: obs.spacesFree,
    targetOccupancyRatio: occupancyRatio,
  };
}

function quantile(sorted, q) {
  if (sorted.length === 0) return null;
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  if (sorted[base + 1] !== undefined) {
    return Number((sorted[base] + rest * (sorted[base + 1] - sorted[base])).toFixed(3));
  }
  return sorted[base];
}

export function predictSeasonalPersistence(historyRows, targetTimestampUtc) {
  if (!Array.isArray(historyRows) || !isCanonicalUtcTimestamp(targetTimestampUtc)) return null;
  const targetDt = new Date(targetTimestampUtc);
  const targetMs = targetDt.getTime();
  const dow = targetDt.getUTCDay();
  const hour = targetDt.getUTCHours();

  const strictlyPrior = historyRows.filter((r) => r && r.observedMs < targetMs);
  const bucketMatches = strictlyPrior.filter(
    (r) => r.dayOfWeekUtc === dow && r.hourOfDayUtc === hour,
  );
  const pool = (bucketMatches.length >= 2 ? bucketMatches : strictlyPrior)
    .map((r) => r.targetSpacesFree)
    .sort((a, b) => a - b);

  if (pool.length === 0) return null;
  return {
    q10: quantile(pool, 0.1),
    q50: quantile(pool, 0.5),
    q90: quantile(pool, 0.9),
    sampleCount: pool.length,
  };
}

export function evaluateTemporalHoldout(
  rawObservations,
  horizonMinutes = 15,
  {
    minHistoryRows = MIN_AUTHORIZED_HISTORY_ROWS,
    minSpanMs = MIN_AUTHORIZED_SPAN_MS,
    modelMetadata = null,
  } = {},
) {
  const rawRows = (Array.isArray(rawObservations) ? rawObservations : [])
    .map((o) => buildFeatureRow(o, horizonMinutes))
    .filter(Boolean)
    .sort((a, b) => a.observedMs - b.observedMs);

  const uniqueFacilities = new Set(rawRows.map((r) => r.facilityId));
  if (rawRows.length > 0 && uniqueFacilities.size !== 1) {
    return {
      status: 'withheld',
      reason: 'Per-facility cadence verification requires observations from a single facilityId',
      rowCount: rawRows.length,
      horizonMinutes,
      metrics: null,
    };
  }

  const rows = rawRows;
  if (rows.length < minHistoryRows) {
    return {
      status: 'withheld',
      reason: `Insufficient authorized timestamped history (${rows.length}/${minHistoryRows} required)`,
      rowCount: rows.length,
      horizonMinutes,
      metrics: null,
    };
  }

  // Verify authentic per-facility cadence (no duplicates, <=6h max gap, <=60m median cadence)
  const gapsMs = [];
  for (let i = 1; i < rows.length; i += 1) {
    const delta = rows[i].observedMs - rows[i - 1].observedMs;
    if (delta <= 0) {
      return {
        status: 'withheld',
        reason: 'Duplicate timestamps fail authentic per-facility cadence verification',
        rowCount: rows.length,
        horizonMinutes,
        metrics: null,
      };
    }
    if (delta > 6 * 3600 * 1000) {
      return {
        status: 'withheld',
        reason: 'Observation history has a gap exceeding 6 hours',
        rowCount: rows.length,
        horizonMinutes,
        metrics: null,
      };
    }
    gapsMs.push(delta);
  }
  const sortedGaps = [...gapsMs].sort((a, b) => a - b);
  const medianGapMs = sortedGaps[Math.floor(sortedGaps.length / 2)] ?? Infinity;
  if (medianGapMs > 60 * 60 * 1000) {
    return {
      status: 'withheld',
      reason: 'Median observation cadence exceeds 60 minutes',
      rowCount: rows.length,
      horizonMinutes,
      metrics: null,
    };
  }

  const spanMs = rows[rows.length - 1].observedMs - rows[0].observedMs;
  if (spanMs < minSpanMs) {
    return {
      status: 'withheld',
      reason: 'Authorized observation span is less than 7 days',
      rowCount: rows.length,
      horizonMinutes,
      metrics: null,
    };
  }

  // Require explicit frozen model/version/license/hash provenance before qualifying forecasts
  const frozenHash =
    isPlainObject(modelMetadata) && typeof modelMetadata.frozenArtifactSha256 === 'string'
      ? modelMetadata.frozenArtifactSha256.trim()
      : '';
  if (
    !isPlainObject(modelMetadata) ||
    !isNonEmptyString(modelMetadata.modelId) ||
    !isNonEmptyString(modelMetadata.modelVersion) ||
    !isNonEmptyString(modelMetadata.authorizedDataLicense) ||
    !/^[a-f0-9]{64}$/i.test(frozenHash) ||
    modelMetadata.featureSchemaVersion !== OCCUPANCY_FEATURE_SCHEMA.version ||
    !isCanonicalUtcTimestamp(modelMetadata.trainedAt)
  ) {
    return {
      status: 'withheld',
      reason:
        'Missing authorized modelId, modelVersion, license, frozenArtifactSha256, schema version, or trainedAt',
      rowCount: rows.length,
      horizonMinutes,
      metrics: null,
    };
  }

  // Independent strictly post-training out-of-time holdout
  const trainedAtMs = Date.parse(modelMetadata.trainedAt);
  const train = rows.filter((r) => r.observedMs <= trainedAtMs);
  const test = rows.filter((r) => r.observedMs > trainedAtMs);
  const trainSpanMs =
    train.length >= 2 ? train[train.length - 1].observedMs - train[0].observedMs : 0;

  if (train.length < minHistoryRows || trainSpanMs < minSpanMs) {
    return {
      status: 'withheld',
      reason: 'Insufficient pre-training authorized history strictly at or before trainedAt',
      rowCount: rows.length,
      horizonMinutes,
      metrics: null,
    };
  }

  if (test.length < MIN_HOLDOUT_EVALUATED) {
    return {
      status: 'withheld',
      reason: `Independent post-training holdout requires >=${MIN_HOLDOUT_EVALUATED} observations strictly after trainedAt (got ${test.length})`,
      rowCount: rows.length,
      horizonMinutes,
      metrics: null,
    };
  }

  let absErrorSum = 0;
  let insideInterval = 0;
  let evaluated = 0;

  for (const row of test) {
    const pred = predictSeasonalPersistence(train, row.observedAt);
    if (!pred) continue;
    absErrorSum += Math.abs(row.targetSpacesFree - pred.q50);
    if (row.targetSpacesFree >= pred.q10 && row.targetSpacesFree <= pred.q90) {
      insideInterval += 1;
    }
    evaluated += 1;
    train.push(row);
  }

  if (evaluated < MIN_HOLDOUT_EVALUATED) {
    return {
      status: 'withheld',
      reason: `Insufficient temporal holdout samples (${evaluated}/${MIN_HOLDOUT_EVALUATED} required)`,
      rowCount: rows.length,
      horizonMinutes,
      metrics: null,
    };
  }

  const mae = Number((absErrorSum / evaluated).toFixed(3));
  const intervalCoverage = Number((insideInterval / evaluated).toFixed(3));
  const calibrationError = Number(Math.abs(intervalCoverage - 0.8).toFixed(3));

  if (mae > MAX_ALLOWED_MAE || calibrationError > MAX_ALLOWED_CALIBRATION_ERROR) {
    return {
      status: 'withheld',
      reason: `Holdout accuracy/calibration failed gate (MAE=${mae}, calErr=${calibrationError})`,
      rowCount: rows.length,
      horizonMinutes,
      metrics: { mae, intervalCoverage, calibrationError, evaluated },
    };
  }

  return {
    status: 'ready',
    modelId: modelMetadata.modelId.trim(),
    modelVersion: modelMetadata.modelVersion.trim(),
    frozenArtifactSha256: frozenHash.toLowerCase(),
    trainedAt: modelMetadata.trainedAt.trim(),
    rowCount: rows.length,
    horizonMinutes,
    metrics: { mae, intervalCoverage, calibrationError, evaluated },
  };
}

export const MAX_OBSERVATION_STALENESS_MINUTES = 30;

/**
 * Resolve frozen model provenance from the server environment (JSON, no secrets).
 * Absent/invalid metadata intentionally leaves forecasts withheld.
 */
export function resolveOccupancyModelMetadata(env = process.env) {
  const raw = env?.PARKENEXEUS_OCCUPANCY_MODEL_METADATA;
  if (typeof raw !== 'string' || raw.trim().length === 0) return null;
  try {
    const parsed = JSON.parse(raw);
    return isPlainObject(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function withheldHorizon(horizonMinutes, reason) {
  return {
    horizonMinutes,
    status: 'withheld',
    reason,
    baseline: null,
    model: null,
    modelMetadata: null,
    metrics: null,
  };
}

/**
 * Build per-facility, per-horizon forecasts (15/30/60 min).
 *
 * - Only authorized observations are used; unauthorized rows are dropped and a
 *   facility with none is explicitly withheld.
 * - A stale latest observation (older than maxStalenessMinutes) withholds every
 *   horizon; no number is produced from stale data.
 * - Each horizon must also pass evaluateTemporalHoldout (history rows/span,
 *   temporal holdout samples, calibration/MAE, frozen model metadata).
 * - Withheld horizons never contain a numeric prediction.
 */
export function buildOccupancyForecast({
  observations = [],
  nowMs = Date.now(),
  horizons = SUPPORTED_HORIZONS_MINUTES,
  modelMetadata = null,
  maxStalenessMinutes = MAX_OBSERVATION_STALENESS_MINUTES,
} = {}) {
  const activeHorizons = (Array.isArray(horizons) ? horizons : SUPPORTED_HORIZONS_MINUTES).filter(
    (h) => SUPPORTED_HORIZONS_MINUTES.includes(h),
  );
  const byFacility = new Map();
  for (const obs of Array.isArray(observations) ? observations : []) {
    if (!obs || !isNonEmptyString(obs.facilityId)) continue;
    const list = byFacility.get(obs.facilityId) ?? [];
    list.push(obs);
    byFacility.set(obs.facilityId, list);
  }

  const facilities = [];
  for (const [facilityId, allRows] of [...byFacility.entries()].sort((a, b) =>
    a[0].localeCompare(b[0]),
  )) {
    const authorizedRows = allRows
      .filter((row) => row.authorized === true && isCanonicalUtcTimestamp(row.observedAt))
      .sort((a, b) => Date.parse(a.observedAt) - Date.parse(b.observedAt));

    if (authorizedRows.length === 0) {
      facilities.push({
        facilityId,
        latestObservedAt: null,
        observationAgeMinutes: null,
        stale: null,
        horizons: activeHorizons.map((h) => withheldHorizon(h, 'No authorized observations')),
      });
      continue;
    }

    const latestMs = Date.parse(authorizedRows[authorizedRows.length - 1].observedAt);
    const observationAgeMinutes = Math.max(0, Math.floor((nowMs - latestMs) / 60_000));
    const stale = nowMs - latestMs > maxStalenessMinutes * 60_000;

    const horizonResults = activeHorizons.map((horizonMinutes) => {
      if (stale) {
        return withheldHorizon(
          horizonMinutes,
          `Latest authorized observation is stale (${observationAgeMinutes} min old; max ${maxStalenessMinutes})`,
        );
      }
      const evaluated = evaluateTemporalHoldout(authorizedRows, horizonMinutes, {
        modelMetadata,
      });
      if (evaluated.status !== 'ready') {
        return withheldHorizon(horizonMinutes, evaluated.reason);
      }
      const targetTimestampUtc = new Date(latestMs + horizonMinutes * 60_000).toISOString();
      const featureRows = authorizedRows
        .map((row) => buildFeatureRow(row, horizonMinutes))
        .filter(Boolean);
      const baseline = predictSeasonalPersistence(featureRows, targetTimestampUtc);
      if (!baseline) {
        return withheldHorizon(horizonMinutes, 'Seasonal persistence baseline could not be computed');
      }
      return {
        horizonMinutes,
        status: 'ready',
        reason: null,
        baseline,
        model: {
          spacesFree: baseline.q50,
          uncertainty: {
            low: baseline.q10,
            high: baseline.q90,
            level: 0.8,
            method: 'seasonal persistence empirical q10-q90 (baseline model)',
          },
        },
        modelMetadata: {
          modelId: evaluated.modelId,
          modelVersion: evaluated.modelVersion,
          frozenArtifactSha256: evaluated.frozenArtifactSha256,
        },
        metrics: evaluated.metrics,
      };
    });

    facilities.push({
      facilityId,
      latestObservedAt: authorizedRows[authorizedRows.length - 1].observedAt,
      observationAgeMinutes,
      stale,
      horizons: horizonResults,
    });
  }

  return {
    generatedAt: new Date(nowMs).toISOString(),
    horizons: activeHorizons,
    facilities,
  };
}
