// Independent QA harness for api/tests/qa.
// Mounts the exported app handler on an ephemeral loopback port. Deliberately
// self-contained: it shares no fixtures or helpers with the developer suite in
// api/tests/api, so QA expectations come from docs/API_CONTRACT.md and
// docs/DATA_MODEL.md rather than from the implementation's own tests.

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
    id: 'fac_qa_base',
    name: 'QA Facility',
    displayName: 'QA Facility',
    locality: 'Berlin',
    address: '1 QA Street',
    latitude: 52.52,
    longitude: 13.405,
    facilityType: 'surface',
    operator: { name: 'QA Operator', authorizationVerified: false },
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
    conditions: ['QA fixture'],
    sourceRevision: 'rev-qa-1',
    source: {
      id: 'src_qa_fixtures',
      name: 'PARKENEXEUS QA fixtures',
      url: 'local://tests/qa',
      license: 'test-only',
      attribution: 'PARKENEXEUS QA fixtures',
      retrievedAt: RETRIEVED_AT,
    },
    isDemo: false,
    disclaimer: DISCLAIMER,
    ...overrides,
  };
}

export function verifiedRecord(overrides = {}) {
  return baseRecord({
    id: 'fac_qa_verified_berlin',
    name: 'QA Verified Berlin Lot',
    displayName: 'QA Verified Berlin Lot',
    locality: 'Berlin',
    verification: {
      state: 'verified',
      sourceRight: true,
      operatorAuthorization: true,
      conditionsVerified: true,
      evidence: [{ type: 'license', reference: 'tests/qa/license' }],
      verifiedAt: RETRIEVED_AT,
    },
    availability: {
      state: 'known',
      spacesFree: 12,
      spacesTotal: 80,
      source: 'QA sensor',
      observedAt: OBSERVED_AT,
    },
    ...overrides,
  });
}

export function demoRecord(overrides = {}) {
  return baseRecord({
    id: 'fac_qa_demo_berlin',
    name: 'QA Demo Berlin Lot',
    displayName: '[DEMO DATA] QA Demo Berlin Lot - synthetic',
    locality: 'Berlin',
    latitude: 52.53,
    longitude: 13.41,
    isDemo: true,
    verification: {
      state: 'demo',
      sourceRight: false,
      operatorAuthorization: false,
      conditionsVerified: false,
      evidence: [{ type: 'synthetic', reference: 'tests/qa/demo' }],
      verifiedAt: null,
    },
    ...overrides,
  });
}

function curatorAuthFor(record) {
  const v = record.verification ?? {};
  return {
    facilityId: record.id,
    sourceId: record.source?.id ?? record.source?.name ?? 'src_qa_fixtures',
    sourceRevision: record.sourceRevision ?? 'rev-qa-1',
    approvedDigest: computeApprovedRecordDigest(record, v),
    decision: v.state === 'verified' ? 'approved' : 'rejected',
    sourceRight: v.sourceRight === true,
    operatorAuthorization: v.operatorAuthorization === true,
    conditionsVerified: v.conditionsVerified === true,
    evidence: v.evidence ?? [],
    verifiedAt: v.verifiedAt ?? null,
    reviewedBy: 'qa-curator',
  };
}

export function createQaStore({ facilities = [], demoFacilities = [], authorizations, now } = {}) {
  return createStore({
    facilities,
    demoFacilities,
    authorizations:
      authorizations ??
      facilities.filter((f) => f.verification?.state === 'verified').map(curatorAuthFor),
    now: now ?? (() => Date.parse(OBSERVED_AT) + 60_000),
  });
}

export async function startServer(t, store = createQaStore()) {
  const server = http.createServer(createApp({ store }));
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return `http://127.0.0.1:${server.address().port}`;
}

export async function request(baseUrl, path, init) {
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
