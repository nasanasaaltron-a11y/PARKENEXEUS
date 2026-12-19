// QA visibility tests derived from docs/API_CONTRACT.md ("Public visibility
// rule") and docs/DATA_MODEL.md (verification state machine invariant).

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OBSERVED_AT,
  createQaStore,
  demoRecord,
  request,
  startServer,
  verifiedRecord,
} from './helpers.js';

const AUTHORIZATION_FLAGS = ['sourceRight', 'operatorAuthorization', 'conditionsVerified'];

function fullVerification(overrides = {}) {
  return {
    state: 'verified',
    sourceRight: true,
    operatorAuthorization: true,
    conditionsVerified: true,
    evidence: [{ type: 'license', reference: 'tests/qa/license' }],
    verifiedAt: '2026-12-19T14:00:00.000Z',
    ...overrides,
  };
}

test('a verified record missing any one authorization boolean is excluded from public discovery', async (t) => {
  const facilities = [verifiedRecord()];
  for (const flag of AUTHORIZATION_FLAGS) {
    facilities.push(
      verifiedRecord({
        id: `fac_qa_missing_${flag}`,
        verification: fullVerification({ [flag]: false }),
      }),
    );
  }
  const baseUrl = await startServer(t, createQaStore({ facilities }));

  const { response, body } = await request(baseUrl, '/facilities');

  assert.equal(response.status, 200);
  assert.deepEqual(
    body.items.map((item) => item.id),
    ['fac_qa_verified_berlin'],
  );
});

test('verified state alone is not enough: missing evidence or verifiedAt also fails closed', async (t) => {
  const facilities = [
    verifiedRecord({ id: 'fac_qa_no_evidence', verification: fullVerification({ evidence: [] }) }),
    verifiedRecord({
      id: 'fac_qa_no_verified_at',
      verification: fullVerification({ verifiedAt: null }),
    }),
    verifiedRecord({
      id: 'fac_qa_unverified_state',
      verification: fullVerification({ state: 'unverified' }),
    }),
    verifiedRecord({ id: 'fac_qa_is_demo_flag', verification: fullVerification(), isDemo: true }),
  ];
  const baseUrl = await startServer(t, createQaStore({ facilities }));

  const { body } = await request(baseUrl, '/facilities');
  assert.deepEqual(body.items, []);
});

test('demo records appear only with the literal includeDemo=true', async (t) => {
  const baseUrl = await startServer(t, createQaStore({ demoFacilities: [demoRecord()] }));

  for (const value of ['TRUE', '1', 'yes', 'false', '']) {
    const { body } = await request(baseUrl, `/facilities?includeDemo=${encodeURIComponent(value)}`);
    assert.equal(body.items.length, 0, `includeDemo=${value}`);
    assert.equal(body.meta.demoIncluded, false, `includeDemo=${value}`);
  }

  const { body } = await request(baseUrl, '/facilities?includeDemo=true');
  assert.equal(body.items.length, 1);
  assert.equal(body.meta.demoIncluded, true);
});

test('demo records are always labelled [DEMO DATA], even with a forged unprefixed displayName', async (t) => {
  const baseUrl = await startServer(
    t,
    createQaStore({
      demoFacilities: [
        demoRecord({ id: 'fac_qa_demo_forged', displayName: 'Free Parking Downtown' }),
        demoRecord({ id: 'fac_qa_demo_lowercase', displayName: '[demo data] lowercase forgery' }),
        demoRecord({ id: 'fac_qa_demo_missing', displayName: undefined, name: 'Unlabelled' }),
      ],
    }),
  );

  const { body } = await request(baseUrl, '/facilities?includeDemo=true');

  assert.equal(body.items.length, 3);
  for (const item of body.items) {
    assert.equal(item.isDemo, true, item.id);
    assert.ok(item.displayName.startsWith('[DEMO DATA] '), `${item.id}: ${item.displayName}`);
  }
});

test('spacesFree never surfaces unless availability.state is known', async (t) => {
  const baseUrl = await startServer(
    t,
    createQaStore({
      demoFacilities: [
        demoRecord({
          id: 'fac_qa_avail_stale',
          availability: {
            state: 'stale',
            spacesFree: 7,
            spacesTotal: 50,
            source: 'Old sensor',
            observedAt: '2026-12-10T08:00:00.000Z',
          },
        }),
        demoRecord({
          id: 'fac_qa_avail_unknown',
          availability: {
            state: 'unknown',
            spacesFree: 3,
            spacesTotal: 50,
            source: null,
            observedAt: null,
          },
        }),
        demoRecord({
          id: 'fac_qa_avail_known',
          availability: {
            state: 'known',
            spacesFree: 42,
            spacesTotal: 50,
            source: 'QA sensor',
            observedAt: OBSERVED_AT,
          },
        }),
      ],
    }),
  );

  const { body } = await request(baseUrl, '/facilities?includeDemo=true');
  const byId = new Map(body.items.map((item) => [item.id, item]));

  assert.equal(byId.get('fac_qa_avail_stale').availability.spacesFree, null);
  assert.equal(byId.get('fac_qa_avail_unknown').availability.spacesFree, null);
  assert.equal(byId.get('fac_qa_avail_known').availability.spacesFree, 42);
});
