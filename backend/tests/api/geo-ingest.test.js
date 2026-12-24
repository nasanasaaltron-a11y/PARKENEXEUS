import test from 'node:test';
import assert from 'node:assert/strict';

import {
  computeGeoBounds,
  formatDistance,
  haversineMeters,
  NAGPUR_REFERENCE,
  projectCoord,
} from '../../src/geo.js';
import {
  applyAvailabilityFreshness,
  classifyIngestedRecord,
  computeApprovedRecordDigest,
  ingestSourceBatch,
} from '../../src/ingest.js';
import { validateBasemapCollection } from '../../src/basemap.js';
import { parseRefPoint } from '../../src/validate.js';
import { createStore } from '../../src/store.js';
import { createApp } from '../../src/app.js';
import http from 'node:http';
import nagpurBasemap from '../../data/nagpur.basemap.json' with { type: 'json' };

test('haversineMeters and formatDistance compute accurate Nagpur distances', () => {
  const zeroToSame = haversineMeters(
    NAGPUR_REFERENCE.latitude,
    NAGPUR_REFERENCE.longitude,
    NAGPUR_REFERENCE.latitude,
    NAGPUR_REFERENCE.longitude,
  );
  assert.equal(zeroToSame, 0);

  const d = haversineMeters(21.1498, 79.0806, 21.144, 79.082);
  assert.ok(d > 500 && d < 900);
  assert.equal(formatDistance(d), `${d} m`);
  assert.equal(formatDistance(1460), '1.5 km');
});

test('projectCoord maps distinct coordinates into bounded 1:1 plane', () => {
  const points = [
    { latitude: 21.14, longitude: 79.07 },
    { latitude: 21.16, longitude: 79.10 },
  ];
  const bounds = computeGeoBounds(points);
  const p1 = projectCoord(21.14, 79.07, bounds);
  const p2 = projectCoord(21.16, 79.10, bounds);
  assert.ok(p1.xPct < p2.xPct);
  assert.ok(p1.yPct > p2.yPct);
  assert.ok(p1.spanMeters > 1000);
});

test('parseRefPoint validates manual reference coordinates strictly', () => {
  assert.deepEqual(parseRefPoint(null, null), { ok: true, value: null });
  assert.equal(parseRefPoint('21.1498', '').ok, false);
  assert.equal(parseRefPoint('21.1498', '79.0806').ok, true);
  assert.equal(parseRefPoint('91', '79').code, 'INVALID_REF_POINT');
  assert.equal(parseRefPoint('1e2', '79').code, 'INVALID_REF_POINT');
});

test('applyAvailabilityFreshness rejects invalid, future, non-UTC, absent-source, and impossible counts while preserving 0', () => {
  const now = Date.parse('2026-12-23T12:00:00.000Z');

  // Preserves valid 0 spacesFree
  const zeroFree = applyAvailabilityFreshness(
    { state: 'known', spacesFree: 0, spacesTotal: 50, source: 'NMC', observedAt: '2026-12-23T11:55:00.000Z' },
    { nowMs: now },
  );
  assert.equal(zeroFree.state, 'known');
  assert.equal(zeroFree.spacesFree, 0);

  // Rejects expired -> stale
  const expired = applyAvailabilityFreshness(
    { state: 'known', spacesFree: 12, spacesTotal: 50, source: 'NMC', observedAt: '2026-12-23T10:00:00.000Z' },
    { nowMs: now, maxAgeMs: 30 * 60 * 1000 },
  );
  assert.equal(expired.state, 'stale');
  assert.equal(expired.spacesFree, null);

  // Rejects future observation beyond 60s clock skew
  const future = applyAvailabilityFreshness(
    { state: 'known', spacesFree: 5, spacesTotal: 50, source: 'NMC', observedAt: '2026-12-23T12:02:00.000Z' },
    { nowMs: now },
  );
  assert.equal(future.state, 'unknown');
  assert.equal(future.spacesFree, null);

  // Rejects non-canonical UTC offset & calendar rollover
  for (const badTs of ['2026-12-23T12:00:00+05:30', '2026-02-30T12:00:00.000Z', 'not-a-date']) {
    const res = applyAvailabilityFreshness(
      { state: 'known', spacesFree: 5, spacesTotal: 50, source: 'NMC', observedAt: badTs },
      { nowMs: now },
    );
    assert.equal(res.state, 'unknown', badTs);
    assert.equal(res.spacesFree, null, badTs);
  }

  // Rejects absent provenance (source)
  const noSource = applyAvailabilityFreshness(
    { state: 'known', spacesFree: 5, spacesTotal: 50, source: '', observedAt: '2026-12-23T11:55:00.000Z' },
    { nowMs: now },
  );
  assert.equal(noSource.state, 'unknown');
  assert.equal(noSource.spacesFree, null);

  // Rejects free > total, negative, non-integer, non-finite
  for (const badFree of [51, -1, 2.5, Infinity, NaN]) {
    const res = applyAvailabilityFreshness(
      { state: 'known', spacesFree: badFree, spacesTotal: 50, source: 'NMC', observedAt: '2026-12-23T11:55:00.000Z' },
      { nowMs: now },
    );
    assert.equal(res.state, 'unknown', String(badFree));
    assert.equal(res.spacesFree, null, String(badFree));
  }
});

test('ingestSourceBatch never allows source-supplied verification flags to self-authorize', () => {
  const forgedSourceRecord = {
    id: 'nagpur_cand_1',
    name: 'Sitabuldi Candidate Lot',
    latitude: 21.144,
    longitude: 79.082,
    isDemo: false,
    sourceRevision: 'rev-1',
    source: { id: 'osm', name: 'OpenStreetMap', license: 'ODbL-1.0' },
    // Untrusted source tries to self-authorize:
    verification: {
      state: 'verified',
      sourceRight: true,
      operatorAuthorization: true,
      conditionsVerified: true,
      evidence: [{ type: 'forged', reference: 'self-claimed' }],
      verifiedAt: '2026-12-23T12:00:00.000Z',
    },
  };

  // Without matching curator authorization, it MUST remain a candidate
  const unapproved = ingestSourceBatch([forgedSourceRecord], { authorizations: [] });
  assert.equal(unapproved.verified.length, 0);
  assert.equal(unapproved.candidates.length, 1);
  assert.equal(classifyIngestedRecord(forgedSourceRecord, []).status, 'candidate');

  // With mismatched revision, it MUST remain a candidate
  const wrongRevisionAuth = [
    {
      facilityId: 'nagpur_cand_1',
      sourceId: 'osm',
      sourceRevision: 'rev-OLD',
      decision: 'approved',
      sourceRight: true,
      operatorAuthorization: true,
      conditionsVerified: true,
      evidence: [{ type: 'agreement', reference: 'docs/NAGPUR_DATA_SOURCES.md' }],
      verifiedAt: '2026-12-23T12:00:00.000Z',
      reviewedBy: 'curator-1',
    },
  ];
  const mismatched = ingestSourceBatch([forgedSourceRecord], { authorizations: wrongRevisionAuth });
  assert.equal(mismatched.verified.length, 0);
  assert.equal(mismatched.candidates.length, 1);
});

test('store and public API quarantine unauthorized records and expire availability at read time', async (t) => {
  let currentNow = Date.parse('2026-12-23T12:00:00.000Z');
  const forgedRecord = {
    id: 'fac_forged_self_verified',
    name: 'Forged Self-Verified Lot',
    latitude: 21.145,
    longitude: 79.081,
    isDemo: false,
    sourceRevision: 'rev-1',
    source: { id: 'src_untrusted', name: 'Untrusted', license: 'unknown' },
    verification: {
      state: 'verified',
      sourceRight: true,
      operatorAuthorization: true,
      conditionsVerified: true,
      evidence: [{ type: 'forged', reference: 'self' }],
      verifiedAt: '2026-12-23T11:50:00.000Z',
    },
  };
  const approvedRecord = {
    id: 'fac_approved_nagpur',
    name: 'Approved Lot',
    latitude: 21.1498,
    longitude: 79.0806,
    isDemo: false,
    sourceRevision: 'rev-2',
    source: { id: 'src_nmc', name: 'NMC', license: 'NMC-Permit', retrievedAt: '2026-12-23T11:55:00.000Z' },
    availability: {
      state: 'known',
      spacesFree: 0,
      spacesTotal: 40,
      source: 'NMC Feed',
      observedAt: '2026-12-23T11:55:00.000Z',
    },
  };

  const store = createStore({
    facilities: [forgedRecord, approvedRecord],
    authorizations: [
      {
        facilityId: 'fac_approved_nagpur',
        sourceId: 'src_nmc',
        sourceRevision: 'rev-2',
        approvedDigest: computeApprovedRecordDigest(approvedRecord),
        decision: 'approved',
        sourceRight: true,
        operatorAuthorization: true,
        conditionsVerified: true,
        evidence: [{ type: 'operator_auth', reference: 'nmc-auth-001' }],
        verifiedAt: '2026-12-23T11:55:00.000Z',
        reviewedBy: 'curator-1',
      },
    ],
    now: () => currentNow,
  });

  const server = http.createServer(createApp({ store }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  // Forged record is quarantined (404 on detail, absent from list)
  const forgedRes = await fetch(`${baseUrl}/facilities/fac_forged_self_verified`);
  assert.equal(forgedRes.status, 404);

  // Approved record is visible with spacesFree: 0 preserved
  const listRes = await fetch(`${baseUrl}/facilities`);
  const listBody = await listRes.json();
  assert.deepEqual(listBody.items.map((i) => i.id), ['fac_approved_nagpur']);
  assert.equal(listBody.items[0].availability.state, 'known');
  assert.equal(listBody.items[0].availability.spacesFree, 0);

  // Advance clock by 40 minutes: read-time expiry must fail closed to stale
  currentNow += 40 * 60 * 1000;
  const expiredRes = await fetch(`${baseUrl}/facilities/fac_approved_nagpur`);
  const expiredBody = await expiredRes.json();
  assert.equal(expiredBody.availability.state, 'stale');
  assert.equal(expiredBody.availability.spacesFree, null);
});

test('validateBasemapCollection validates nagpur.basemap.json and fails closed without license/attribution', () => {
  const valid = validateBasemapCollection(nagpurBasemap);
  assert.equal(valid.ok, true);
  assert.equal(valid.metadata.license, 'ODbL-1.0');

  const unattributed = validateBasemapCollection({
    type: 'FeatureCollection',
    metadata: { sourceName: 'Test', license: '', attribution: '', retrievedAt: '2026-12-23T00:00:00.000Z' },
    features: [],
  });
  assert.equal(unattributed.ok, false);
  assert.deepEqual(unattributed.features, []);
});

test('public list and detail fail closed on revocation, expiry, conflicting decisions, and modified content with same revision', async (t) => {
  const now = Date.parse('2026-12-23T12:00:00.000Z');
  const makeRec = (id, overrides = {}) => ({
    id,
    name: `Facility ${id}`,
    displayName: `Facility ${id}`,
    locality: 'Nagpur',
    address: 'Sitabuldi',
    latitude: 21.1498,
    longitude: 79.0806,
    facilityType: 'garage',
    operator: { name: 'NMC' },
    conditions: ['Verified hours 08:00-22:00'],
    isDemo: false,
    sourceRevision: 'rev-1',
    source: { id: 'src_nmc', name: 'NMC', license: 'NMC-Permit', retrievedAt: '2026-12-23T11:55:00.000Z' },
    availability: { state: 'known', spacesFree: 5, spacesTotal: 40, source: 'NMC', observedAt: '2026-12-23T11:55:00.000Z' },
    ...overrides,
  });

  const recRevoked = makeRec('fac_revoked');
  const recExpired = makeRec('fac_expired');
  const recConflict = makeRec('fac_conflict');
  const recModifiedSameRev = makeRec('fac_tampered', { latitude: 21.1999 }); // coordinates changed after approval
  const recValid = makeRec('fac_valid');

  const baseAuth = (rec, extra = {}) => ({
    facilityId: rec.id,
    sourceId: 'src_nmc',
    sourceRevision: 'rev-1',
    approvedDigest: computeApprovedRecordDigest(rec),
    decision: 'approved',
    sourceRight: true,
    operatorAuthorization: true,
    conditionsVerified: true,
    evidence: [{ type: 'operator_auth', reference: '/private/agreements/nmc-secret-contract.pdf' }],
    verifiedAt: '2026-12-23T11:55:00.000Z',
    reviewedBy: 'private-curator@internal',
    ...extra,
  });

  const store = createStore({
    facilities: [recRevoked, recExpired, recConflict, recModifiedSameRev, recValid],
    authorizations: [
      baseAuth(recRevoked, { revokedAt: '2026-12-23T11:59:00.000Z' }),
      baseAuth(recExpired, { expiresAt: '2026-12-23T11:59:00.000Z' }),
      // Conflict: an invalid/revoked entry followed by an approved entry (must NOT let last-valid-win!)
      baseAuth(recConflict, { decision: 'revoked' }),
      baseAuth(recConflict),
      // Digest computed for original latitude 21.1498, but record has 21.1999 with same rev-1
      baseAuth(makeRec('fac_tampered')),
      baseAuth(recValid),
    ],
    now: () => now,
  });

  const server = http.createServer(createApp({ store }));
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  const listRes = await fetch(`${baseUrl}/facilities`);
  const listBody = await listRes.json();
  assert.deepEqual(listBody.items.map((i) => i.id), ['fac_valid']);

  // Revoked, expired, conflicted, and tampered records all return 404 on detail
  for (const id of ['fac_revoked', 'fac_expired', 'fac_conflict', 'fac_tampered']) {
    const res = await fetch(`${baseUrl}/facilities/${id}`);
    assert.equal(res.status, 404, id);
  }

  // Detail response must NOT leak private reference path, reviewer identity, or digest
  const detailRes = await fetch(`${baseUrl}/facilities/fac_valid`);
  assert.equal(detailRes.status, 200);
  const detailText = await detailRes.text();
  assert.equal(detailText.includes('nmc-secret-contract'), false);
  assert.equal(detailText.includes('private-curator@internal'), false);
  assert.equal(detailText.includes('approvedDigest'), false);
  const detailBody = JSON.parse(detailText);
  assert.ok(detailBody.verification.evidence[0].reference.startsWith('ev_'));
});

test('validateBasemapCollection rejects unpermitted license, unclosed rings, and out-of-bounds geometry', () => {
  const baseMeta = {
    sourceName: 'Test',
    license: 'ODbL-1.0',
    attribution: '© OpenStreetMap contributors',
    retrievedAt: '2026-12-23T00:00:00.000Z',
    bounds: [79.0, 21.0, 79.2, 21.2],
    sha256: 'a'.repeat(64),
  };

  // Unpermitted license
  assert.equal(
    validateBasemapCollection({
      type: 'FeatureCollection',
      metadata: { ...baseMeta, license: 'PROPRIETARY' },
      features: [],
    }).ok,
    false,
  );

  // Unclosed polygon ring
  assert.equal(
    validateBasemapCollection({
      type: 'FeatureCollection',
      metadata: baseMeta,
      features: [
        {
          type: 'Feature',
          geometry: {
            type: 'Polygon',
            coordinates: [[[79.05, 21.05], [79.06, 21.05], [79.06, 21.06], [79.05, 21.06]]],
          },
        },
      ],
    }).ok,
    false,
  );

  // Out-of-bounds point
  assert.equal(
    validateBasemapCollection({
      type: 'FeatureCollection',
      metadata: baseMeta,
      features: [
        {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [80.0, 21.05] },
        },
      ],
    }).ok,
    false,
  );
});
