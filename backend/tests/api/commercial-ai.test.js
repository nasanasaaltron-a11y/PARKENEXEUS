import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createOnboardingWorkflow,
  verifyAuthorizationSignature,
} from '../../src/onboarding.js';
import { createRateLimiter } from '../../src/security.js';
import { rankParkingOptions } from '../../src/recommendations.js';
import {
  buildOccupancyForecast,
  evaluateTemporalHoldout,
  predictSeasonalPersistence,
  buildFeatureRow,
  resolveOccupancyModelMetadata,
  SUPPORTED_HORIZONS_MINUTES,
} from '../../src/occupancy-ml.js';
import { answerGroundedQuery } from '../../src/assistant.js';
import { createStore } from '../../src/store.js';
import { POST as postAssistant } from '../../../app/api/assistant/route.js';

test('onboarding enforces role separation, HMAC signing, and immutable audit trail', () => {
  const secret = 'test-hmac-signing-key-local-only';
  let t = Date.parse('2026-12-23T12:00:00.000Z');
  const workflow = createOnboardingWorkflow({ hmacSecret: secret, now: () => t });

  const sub = workflow.submitOperatorFacility(
    {
      id: 'fac_nmc_01',
      name: 'NMC Sitabuldi Garage',
      latitude: 21.1445,
      longitude: 79.0821,
      facilityType: 'garage',
      operator: { name: 'NMC Parking' },
      conditions: ['Paid municipal lot 08:00-22:00'],
      availability: { state: 'unknown', spacesFree: null, spacesTotal: 100 },
      sourceRevision: 'rev-2026-12-23',
      source: { id: 'src_nmc', name: 'NMC Submission', license: 'Operator-Auth' },
    },
    { actorRole: 'operator', actorId: 'operator_1' },
  );
  assert.equal(sub.status, 'pending_review');
  assert.equal(sub.record.verification.state, 'unverified');

  // Submitter cannot self-approve
  assert.throws(() =>
    workflow.reviewSubmission(sub.submissionId, {
      actorRole: 'curator',
      curatorId: 'operator_1',
      decision: 'approved',
      sourceRight: true,
      operatorAuthorization: true,
      conditionsVerified: true,
      evidence: [{ type: 'operator_auth', reference: 'doc-1' }],
    }),
  );

  t += 60_000;
  const auth = workflow.reviewSubmission(sub.submissionId, {
    actorRole: 'curator',
    curatorId: 'curator_2',
    decision: 'approved',
    sourceRight: true,
    operatorAuthorization: true,
    conditionsVerified: true,
    evidence: [{ type: 'operator_auth', reference: 'nmc-signed-permit-01' }],
  });

  assert.equal(auth.decision, 'approved');
  assert.equal(verifyAuthorizationSignature(auth, secret), true);
  assert.equal(verifyAuthorizationSignature({ ...auth, approvedDigest: '0'.repeat(64) }, secret), false);

  const revoked = workflow.revokeAuthorization(auth, {
    actorRole: 'curator',
    curatorId: 'curator_2',
    reason: 'Permit expired',
  });
  assert.equal(revoked.decision, 'revoked');
  assert.equal(workflow.getAuditLog().length, 3);
});

test('createRateLimiter enforces maxRequests and returns rate headers', () => {
  const limiter = createRateLimiter({ windowMs: 10_000, maxRequests: 2 });
  const req = new Request('http://localhost/api/health', {
    headers: { 'x-forwarded-for': '127.0.0.2' },
  });
  assert.equal(limiter.check(req, 1000).allowed, true);
  assert.equal(limiter.check(req, 2000).allowed, true);
  const third = limiter.check(req, 3000);
  assert.equal(third.allowed, false);
  assert.ok(third.headers['Retry-After']);
});

test('rankParkingOptions uses only verified records and separates observed vs withheld forecast', () => {
  const verified = {
    id: 'fac_v1',
    displayName: 'NMC Verified Lot',
    latitude: 21.1498,
    longitude: 79.0806,
    isDemo: false,
    operator: { name: 'NMC', authorizationVerified: true },
    verification: { state: 'verified', operatorAuthorization: true },
    availability: { state: 'known', spacesFree: 18, spacesTotal: 50, source: 'NMC Counter', observedAt: '2026-12-23T11:58:00.000Z' },
    conditions: ['Max 4 hours'],
  };
  const demo = { ...verified, id: 'fac_d1', isDemo: true };
  const ranked = rankParkingOptions([demo, verified], {
    refPoint: { latitude: 21.1498, longitude: 79.0806 },
  });
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].facilityId, 'fac_v1');
  assert.equal(ranked[0].forecast, null);
  assert.equal(ranked[0].observed.spacesFree, 18);
  assert.ok(ranked[0].reasons.some((r) => r.includes('straight-line')));
});

test('rankParkingOptions never presents unknown or stale availability as free', () => {
  const base = {
    displayName: 'Verified Lot',
    latitude: 21.1498,
    longitude: 79.0806,
    isDemo: false,
    operator: { name: 'NMC', authorizationVerified: true },
    verification: { state: 'verified', operatorAuthorization: true },
    conditions: [],
  };
  const unknown = rankParkingOptions(
    [{ ...base, id: 'fac_unknown', availability: { state: 'unknown', spacesFree: null, spacesTotal: null } }],
    { refPoint: { latitude: 21.1498, longitude: 79.0806 } },
  );
  assert.equal(unknown[0].observed.spacesFree, null);
  assert.equal(unknown[0].observed.availabilityState, 'unknown');
  assert.ok(unknown[0].reasons.some((r) => r.includes('Live occupancy unknown')));
  assert.equal(unknown[0].reasons.some((r) => /\d+ of .* spaces observed/.test(r)), false);

  const stale = rankParkingOptions(
    [{ ...base, id: 'fac_stale', availability: { state: 'stale', spacesFree: 9, spacesTotal: 40, observedAt: '2026-12-20T10:00:00.000Z' } }],
    { refPoint: { latitude: 21.1498, longitude: 79.0806 } },
  );
  assert.equal(stale[0].observed.spacesFree, null);
  assert.ok(stale[0].reasons.some((r) => r.includes('stale')));
  assert.equal(JSON.stringify(stale).includes('9 of'), false);

  // Deterministic ordering: equal inputs tie-break on facilityId.
  const tied = rankParkingOptions(
    [
      { ...base, id: 'fac_zzz', displayName: 'Z', availability: { state: 'unknown', spacesFree: null } },
      { ...base, id: 'fac_aaa', displayName: 'A', availability: { state: 'unknown', spacesFree: null } },
    ],
    { refPoint: { latitude: 21.1498, longitude: 79.0806 } },
  );
  assert.deepEqual(
    tied.map((entry) => entry.facilityId),
    ['fac_aaa', 'fac_zzz'],
  );
});

test('occupancy ML pipeline withholds forecasts without model/version/holdout qualification even with >=168h span', () => {
  const startMs = Date.parse('2026-12-01T00:00:00.000Z');
  const smallHistory = Array.from({ length: 48 }, (_, i) => ({
    facilityId: 'fac_1',
    observedAt: new Date(startMs + i * 3600_000).toISOString(),
    spacesFree: 10 + (i % 6),
    spacesTotal: 50,
    authorized: true,
  }));
  assert.equal(evaluateTemporalHoldout(smallHistory, 15).status, 'withheld');

  const fullHistory = Array.from({ length: 240 }, (_, i) => ({
    facilityId: 'fac_1',
    observedAt: new Date(startMs + i * 3600_000).toISOString(),
    spacesFree: 12 + ((i % 24) < 12 ? 5 : -4),
    spacesTotal: 50,
    authorized: true,
  }));

  // Even with 240h span, missing model/version/schema metadata MUST withhold forecasts
  const missingMeta = evaluateTemporalHoldout(fullHistory, 15);
  assert.equal(missingMeta.status, 'withheld');

  // Missing frozenArtifactSha256 MUST withhold forecasts
  const missingHash = evaluateTemporalHoldout(fullHistory, 15, {
    modelMetadata: {
      modelId: 'nagpur_persistence_v1',
      modelVersion: '1.0.0',
      authorizedDataLicense: 'NMC-Open-Permit',
      featureSchemaVersion: '1.0',
      trainedAt: '2026-12-08T00:00:00.000Z',
    },
  });
  assert.equal(missingHash.status, 'withheld');

  // Retrospective trainedAt (0 holdout rows strictly after trainedAt) MUST withhold forecasts
  const retrospective = evaluateTemporalHoldout(fullHistory, 15, {
    modelMetadata: {
      modelId: 'nagpur_persistence_v1',
      modelVersion: '1.0.0',
      authorizedDataLicense: 'NMC-Open-Permit',
      frozenArtifactSha256: 'a'.repeat(64),
      featureSchemaVersion: '1.0',
      trainedAt: '2026-12-12T00:00:00.000Z',
    },
  });
  assert.equal(retrospective.status, 'withheld');

  // Mixed facilityIds or gap > 6h fails authentic per-facility cadence verification
  const mixedFacilities = fullHistory.map((r, i) => ({
    ...r,
    facilityId: i === 200 ? 'fac_other' : 'fac_1',
  }));
  const mixedRes = evaluateTemporalHoldout(mixedFacilities, 15, {
    modelMetadata: {
      modelId: 'nagpur_persistence_v1',
      modelVersion: '1.0.0',
      authorizedDataLicense: 'NMC-Open-Permit',
      frozenArtifactSha256: 'a'.repeat(64),
      featureSchemaVersion: '1.0',
      trainedAt: '2026-12-08T00:00:00.000Z',
    },
  });
  assert.equal(mixedRes.status, 'withheld');

  const gappedHistory = fullHistory.filter((_, i) => !(i >= 100 && i <= 110));
  const gapRes = evaluateTemporalHoldout(gappedHistory, 15, {
    modelMetadata: {
      modelId: 'nagpur_persistence_v1',
      modelVersion: '1.0.0',
      authorizedDataLicense: 'NMC-Open-Permit',
      frozenArtifactSha256: 'a'.repeat(64),
      featureSchemaVersion: '1.0',
      trainedAt: '2026-12-08T00:00:00.000Z',
    },
  });
  assert.equal(gapRes.status, 'withheld');

  // Independent strictly post-training out-of-time holdout with frozen artifact qualifies
  const ready = evaluateTemporalHoldout(fullHistory, 15, {
    modelMetadata: {
      modelId: 'nagpur_persistence_v1',
      modelVersion: '1.0.0',
      authorizedDataLicense: 'NMC-Open-Permit',
      frozenArtifactSha256: 'a'.repeat(64),
      featureSchemaVersion: '1.0',
      trainedAt: '2026-12-08T00:00:00.000Z',
    },
  });
  assert.equal(ready.status, 'ready');
  assert.equal(ready.frozenArtifactSha256, 'a'.repeat(64));
  assert.ok(ready.metrics.mae < 5);

  const rows = fullHistory.map((r) => buildFeatureRow(r, 15)).filter(Boolean);
  const pred = predictSeasonalPersistence(rows, new Date(startMs + 241 * 3600_000).toISOString());
  assert.ok(pred.q10 <= pred.q50 && pred.q50 <= pred.q90);
});

const SYNTHETIC_HISTORY_START_MS = Date.parse('2026-12-01T00:00:00.000Z');
const SYNTHETIC_MODEL_METADATA = {
  modelId: 'nagpur_persistence_v1',
  modelVersion: '1.0.0',
  authorizedDataLicense: 'NMC-Open-Permit',
  frozenArtifactSha256: 'a'.repeat(64),
  featureSchemaVersion: '1.0',
  trainedAt: '2026-12-08T00:00:00.000Z',
};

function syntheticAuthorizedHistory(count = 240) {
  return Array.from({ length: count }, (_, i) => ({
    facilityId: 'fac_1',
    observedAt: new Date(SYNTHETIC_HISTORY_START_MS + i * 3600_000).toISOString(),
    spacesFree: 12 + ((i % 24) < 12 ? 5 : -4),
    spacesTotal: 50,
    authorized: true,
  }));
}

test('occupancy forecast withholds every horizon without authorized history and emits no numbers', () => {
  const shortHistory = syntheticAuthorizedHistory(48);
  const shortForecast = buildOccupancyForecast({
    observations: shortHistory,
    nowMs: Date.parse(shortHistory.at(-1).observedAt) + 60_000,
    modelMetadata: SYNTHETIC_MODEL_METADATA,
  });
  assert.equal(shortForecast.facilities.length, 1);
  assert.equal(shortForecast.facilities[0].horizons.length, 3);
  for (const horizon of shortForecast.facilities[0].horizons) {
    assert.equal(horizon.status, 'withheld');
    assert.match(horizon.reason, /Insufficient authorized timestamped history/);
    assert.equal(horizon.baseline, null);
    assert.equal(horizon.model, null);
    assert.equal(horizon.modelMetadata, null);
  }

  const unauthorizedOnly = buildOccupancyForecast({
    observations: [
      {
        facilityId: 'fac_2',
        observedAt: '2026-12-23T10:00:00.000Z',
        spacesFree: 3,
        spacesTotal: 10,
        authorized: false,
      },
    ],
    nowMs: Date.parse('2026-12-23T10:01:00.000Z'),
    modelMetadata: SYNTHETIC_MODEL_METADATA,
  });
  assert.equal(unauthorizedOnly.facilities[0].facilityId, 'fac_2');
  assert.equal(unauthorizedOnly.facilities[0].latestObservedAt, null);
  for (const horizon of unauthorizedOnly.facilities[0].horizons) {
    assert.equal(horizon.status, 'withheld');
    assert.equal(horizon.reason, 'No authorized observations');
    assert.equal(horizon.model, null);
  }
});

test('15/30/60 forecasts expose baseline and uncertainty with frozen model metadata only', () => {
  const history = syntheticAuthorizedHistory();
  const latestMs = Date.parse(history.at(-1).observedAt);
  const forecast = buildOccupancyForecast({
    observations: history,
    nowMs: latestMs + 10 * 60_000,
    modelMetadata: SYNTHETIC_MODEL_METADATA,
  });

  assert.deepEqual(forecast.horizons, [15, 30, 60]);
  assert.deepEqual(forecast.horizons, SUPPORTED_HORIZONS_MINUTES);
  assert.equal(forecast.facilities.length, 1);
  const facility = forecast.facilities[0];
  assert.equal(facility.stale, false);
  assert.equal(facility.observationAgeMinutes, 10);
  for (const horizon of facility.horizons) {
    assert.equal(horizon.status, 'ready', horizon.reason);
    assert.ok(horizon.baseline.q10 <= horizon.baseline.q50);
    assert.ok(horizon.baseline.q50 <= horizon.baseline.q90);
    assert.equal(horizon.model.spacesFree, horizon.baseline.q50);
    assert.equal(horizon.model.uncertainty.low, horizon.baseline.q10);
    assert.equal(horizon.model.uncertainty.high, horizon.baseline.q90);
    assert.equal(horizon.model.uncertainty.level, 0.8);
    assert.match(horizon.model.uncertainty.method, /baseline model/);
    assert.equal(horizon.modelMetadata.frozenArtifactSha256, 'a'.repeat(64));
    assert.ok(horizon.metrics.evaluated >= 30);
  }
});

test('stale latest observation or missing frozen metadata withholds forecasts', () => {
  const history = syntheticAuthorizedHistory();
  const latestMs = Date.parse(history.at(-1).observedAt);

  const staleForecast = buildOccupancyForecast({
    observations: history,
    nowMs: latestMs + 31 * 60_000,
    modelMetadata: SYNTHETIC_MODEL_METADATA,
  });
  assert.equal(staleForecast.facilities[0].stale, true);
  for (const horizon of staleForecast.facilities[0].horizons) {
    assert.equal(horizon.status, 'withheld');
    assert.match(horizon.reason, /stale/i);
    assert.equal(horizon.baseline, null);
    assert.equal(horizon.model, null);
  }

  const noMetadata = buildOccupancyForecast({
    observations: history,
    nowMs: latestMs + 10 * 60_000,
    modelMetadata: null,
  });
  for (const horizon of noMetadata.facilities[0].horizons) {
    assert.equal(horizon.status, 'withheld');
    assert.match(horizon.reason, /Missing authorized modelId/);
    assert.equal(horizon.model, null);
  }

  assert.equal(resolveOccupancyModelMetadata({}), null);
  assert.equal(
    resolveOccupancyModelMetadata({ PARKENEXEUS_OCCUPANCY_MODEL_METADATA: '{bad' }),
    null,
  );
  assert.equal(
    resolveOccupancyModelMetadata({ PARKENEXEUS_OCCUPANCY_MODEL_METADATA: '[1]' }),
    null,
  );
  assert.equal(
    resolveOccupancyModelMetadata({
      PARKENEXEUS_OCCUPANCY_MODEL_METADATA: JSON.stringify(SYNTHETIC_MODEL_METADATA),
    }).modelId,
    'nagpur_persistence_v1',
  );
});

test('grounded assistant reports 0 verified facilities honestly and rejects bad queries', async () => {
  const emptyStore = createStore({ facilities: [], demoFacilities: [], authorizations: [] });
  const ans = answerGroundedQuery('Where can I park near Zero Mile?', emptyStore);
  assert.equal(ans.ok, true);
  assert.equal(ans.citations.length, 0);
  assert.equal(ans.forecastStatus, 'withheld');
  assert.ok(ans.answer.includes('0 curator-verified public parking facilities'));

  // Explicit refusal: no matching verified records are never replaced by invented facilities.
  const refusal = answerGroundedQuery('Is there free parking under a bridge?', emptyStore);
  assert.equal(refusal.ok, true);
  assert.equal(refusal.citations.length, 0);
  assert.match(refusal.answer, /0 curator-verified/);
  assert.equal(refusal.answer.includes('fac_'), false);

  const res = await postAssistant(
    new Request('http://localhost/api/assistant', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: 'Any verified parking in Nagpur?' }),
    }),
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.forecastStatus, 'withheld');

  const badRes = await postAssistant(
    new Request('http://localhost/api/assistant', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: '   ' }),
    }),
  );
  assert.equal(badRes.status, 400);
});
