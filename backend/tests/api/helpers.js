// Shared fixtures and an ephemeral-port harness for the API tests.
// No external network: the server binds 127.0.0.1 on an OS-assigned port.

import http from 'node:http';
import { createApp } from '../../src/app.js';
import { computeApprovedRecordDigest } from '../../src/ingest.js';
import { createStore } from '../../src/store.js';

export const RETRIEVED_AT = '2026-12-19T14:00:00.000Z';
export const OBSERVED_AT = '2026-12-19T13:45:00.000Z';
export const DISCLAIMER =
  'Verify current rules and signage on site. This is not a guarantee of parking availability.';

function baseRecord(overrides = {}) {
  return {
    id: 'fac_test_001',
    name: 'Test Facility',
    displayName: 'Test Facility',
    locality: 'Berlin',
    address: '1 Test Street',
    latitude: 52.52,
    longitude: 13.405,
    facilityType: 'surface',
    operator: { name: 'Test Operator', authorizationVerified: false },
    verification: {
      state: 'unverified',
      sourceRight: false,
      operatorAuthorization: false,
      conditionsVerified: false,
      evidence: [],
      verifiedAt: null,
    },
    availability: {
      state: 'unknown',
      spacesFree: null,
      spacesTotal: null,
      source: null,
      observedAt: null,
    },
    conditions: ['Test fixture'],
    sourceRevision: 'rev-test-1',
    source: {
      id: 'src_test_fixtures',
      name: 'PARKENEXEUS test fixtures',
      url: 'local://tests/fixtures',
      license: 'test-only',
      attribution: 'PARKENEXEUS test fixtures',
      retrievedAt: RETRIEVED_AT,
    },
    isDemo: false,
    disclaimer: DISCLAIMER,
    ...overrides,
  };
}

export function verifiedRecord(overrides = {}) {
  return baseRecord({
    id: 'fac_verified_berlin',
    name: 'Verified Berlin Lot',
    displayName: 'Verified Berlin Lot',
    locality: 'Berlin',
    verification: {
      state: 'verified',
      sourceRight: true,
      operatorAuthorization: true,
      conditionsVerified: true,
      evidence: [{ type: 'license', reference: 'tests/license' }],
      verifiedAt: RETRIEVED_AT,
    },
    availability: {
      state: 'known',
      spacesFree: 12,
      spacesTotal: 80,
      source: 'Test sensor',
      observedAt: OBSERVED_AT,
    },
    ...overrides,
  });
}

export function unverifiedRecord(overrides = {}) {
  return baseRecord({
    id: 'fac_unverified_berlin',
    name: 'Unverified Berlin Lot',
    displayName: 'Unverified Berlin Lot',
    ...overrides,
  });
}

export function demoRecord(overrides = {}) {
  return baseRecord({
    id: 'fac_demo_berlin',
    name: 'Demo Berlin Lot',
    displayName: '[DEMO DATA] Demo Berlin Lot — synthetic',
    locality: 'Berlin',
    latitude: 52.53,
    longitude: 13.41,
    isDemo: true,
    verification: {
      state: 'demo',
      sourceRight: false,
      operatorAuthorization: false,
      conditionsVerified: false,
      evidence: [{ type: 'synthetic', reference: 'tests/fixtures' }],
      verifiedAt: null,
    },
    ...overrides,
  });
}

export function curatorAuthFor(record) {
  const v = record.verification ?? {};
  return {
    facilityId: record.id,
    sourceId: record.source?.id ?? record.source?.name ?? 'src_test_fixtures',
    sourceRevision: record.sourceRevision ?? 'rev-test-1',
    approvedDigest: computeApprovedRecordDigest(record, v),
    decision: v.state === 'verified' ? 'approved' : 'rejected',
    sourceRight: v.sourceRight === true,
    operatorAuthorization: v.operatorAuthorization === true,
    conditionsVerified: v.conditionsVerified === true,
    evidence: v.evidence ?? [],
    verifiedAt: v.verifiedAt ?? null,
    reviewedBy: 'test-curator',
  };
}

export function createFixtureStore({ facilities, demoFacilities, authorizations, now } = {}) {
  const resolvedFacilities = facilities ?? [
    verifiedRecord(),
    verifiedRecord({
      id: 'fac_verified_munich',
      name: 'Verified Munich Lot',
      displayName: 'Verified Munich Lot',
      locality: 'Munich',
      latitude: 48.1372,
      longitude: 11.5756,
    }),
    unverifiedRecord(),
  ];
  return createStore({
    facilities: resolvedFacilities,
    demoFacilities: demoFacilities ?? [
      demoRecord(),
      demoRecord({
        id: 'fac_demo_sanfrancisco',
        name: 'Demo SF Lot',
        displayName: '[DEMO DATA] Demo SF Lot — synthetic',
        locality: 'San Francisco',
        latitude: 37.7749,
        longitude: -122.4194,
      }),
    ],
    authorizations:
      authorizations ??
      resolvedFacilities.filter((f) => f.verification?.state === 'verified').map(curatorAuthFor),
    now: now ?? (() => Date.parse(OBSERVED_AT) + 60_000),
  });
}

export async function startTestServer(t, store = createFixtureStore()) {
  const server = http.createServer(createApp({ store }));
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

export async function requestJson(baseUrl, path, init) {
  const response = await fetch(`${baseUrl}${path}`, init);
  const text = await response.text();
  let body = null;
  if (text !== '') {
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
  }
  return { response, body };
}
