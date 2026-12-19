// QA disclosure tests derived from docs/API_CONTRACT.md: "Never disclose
// whether a hidden/unverified record exists" and "No personal data is
// collected or stored", plus the demo labelling rule for the detail endpoint.

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  RETRIEVED_AT,
  createQaStore,
  demoRecord,
  request,
  startServer,
  verifiedRecord,
} from './helpers.js';

const HIDDEN = {
  id: 'fac_qa_hidden_secret_001',
  name: 'Hidden Secret Lot',
  locality: 'Secretville',
  sourceUrl: 'secret://internal/source',
  evidenceRef: 'secret-evidence-ref',
};

function hiddenRecord() {
  return verifiedRecord({
    id: HIDDEN.id,
    name: HIDDEN.name,
    displayName: HIDDEN.name,
    locality: HIDDEN.locality,
    verification: {
      state: 'unverified',
      sourceRight: false,
      operatorAuthorization: false,
      conditionsVerified: false,
      evidence: [{ type: 'internal', reference: HIDDEN.evidenceRef }],
      verifiedAt: null,
    },
    source: {
      name: 'Secret source',
      url: HIDDEN.sourceUrl,
      license: 'secret-license',
      attribution: 'Secret attribution',
      retrievedAt: RETRIEVED_AT,
    },
  });
}

function collectKeys(value, keys = []) {
  if (Array.isArray(value)) {
    for (const entry of value) collectKeys(entry, keys);
  } else if (value !== null && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      keys.push(key);
      collectKeys(entry, keys);
    }
  }
  return keys;
}

test('an unverified id returns the identical 404 as a totally unknown id', async (t) => {
  const baseUrl = await startServer(t, createQaStore({ facilities: [hiddenRecord()] }));

  const hidden = await request(baseUrl, `/facilities/${HIDDEN.id}`);
  const unknown = await request(baseUrl, '/facilities/fac_qa_no_such_id');

  assert.equal(hidden.response.status, 404);
  assert.equal(unknown.response.status, 404);
  assert.equal(JSON.stringify(hidden.body), JSON.stringify(unknown.body));
  assert.deepEqual(hidden.body, unknown.body);
  assert.equal(
    hidden.response.headers.get('content-type'),
    unknown.response.headers.get('content-type'),
  );
});

test('the 404 for a hidden record discloses none of its fields', async (t) => {
  const baseUrl = await startServer(t, createQaStore({ facilities: [hiddenRecord()] }));
  const { response, body } = await request(baseUrl, `/facilities/${HIDDEN.id}`);

  assert.equal(response.status, 404);
  const serialized = JSON.stringify(body);
  for (const [field, value] of Object.entries(HIDDEN)) {
    assert.ok(!serialized.includes(value), `${field} leaked in 404: ${value}`);
  }
});

test('the public list contains no trace of a hidden record', async (t) => {
  const baseUrl = await startServer(t, createQaStore({ facilities: [hiddenRecord()] }));
  const { body } = await request(baseUrl, '/facilities?includeDemo=true');

  const serialized = JSON.stringify(body);
  for (const [field, value] of Object.entries(HIDDEN)) {
    assert.ok(!serialized.includes(value), `${field} leaked in list: ${value}`);
  }
});

test('responses expose no personal-data keys or values', async (t) => {
  const facility = verifiedRecord({
    owner: { name: 'Jane Q. Owner', email: 'qa-person@example.com' },
    customerPhone: '+49-30-0000000',
    operator: {
      name: 'QA Operator',
      authorizationVerified: true,
      contactEmail: 'operator@example.com',
    },
    verification: {
      state: 'verified',
      sourceRight: true,
      operatorAuthorization: true,
      conditionsVerified: true,
      evidence: [{ type: 'license', reference: 'tests/qa/license', email: 'evidence@example.com' }],
      verifiedAt: RETRIEVED_AT,
      verifiedBy: 'Jane Q. Owner',
    },
    source: {
      name: 'QA source',
      url: 'local://tests/qa',
      license: 'test-only',
      attribution: 'PARKENEXEUS QA fixtures',
      retrievedAt: RETRIEVED_AT,
      contact: 'source-contact@example.com',
    },
  });
  const baseUrl = await startServer(t, createQaStore({ facilities: [facility] }));

  const list = await request(baseUrl, '/facilities');
  const detail = await request(baseUrl, `/facilities/${facility.id}`);
  assert.equal(detail.response.status, 200);

  const forbiddenKey = /email|phone|contact|owner|customer|person|user/i;
  const forbiddenValues = [
    'qa-person@example.com',
    '+49-30-0000000',
    'Jane Q. Owner',
    'operator@example.com',
    'evidence@example.com',
    'source-contact@example.com',
  ];

  for (const [label, body] of [
    ['list', list.body],
    ['detail', detail.body],
  ]) {
    const keys = collectKeys(body);
    assert.deepEqual(
      keys.filter((key) => forbiddenKey.test(key)),
      [],
      label,
    );
    const serialized = JSON.stringify(body);
    for (const value of forbiddenValues) {
      assert.ok(!serialized.includes(value), `${label}: leaked ${value}`);
    }
  }
});

test('a demo record is returned by id and stays labelled', async (t) => {
  const baseUrl = await startServer(
    t,
    createQaStore({
      demoFacilities: [demoRecord({ id: 'fac_qa_demo_detail', displayName: 'Unforged name' })],
    }),
  );
  const { response, body } = await request(baseUrl, '/facilities/fac_qa_demo_detail');
  assert.equal(response.status, 200);
  assert.equal(body.isDemo, true);
  assert.ok(body.displayName.startsWith('[DEMO DATA] '));
});

test('detail of a verified record returns the public facility shape', async (t) => {
  const baseUrl = await startServer(t, createQaStore({ facilities: [verifiedRecord()] }));
  const { response, body } = await request(baseUrl, '/facilities/fac_qa_verified_berlin');
  assert.equal(response.status, 200);
  assert.equal(body.isDemo, false);
  assert.equal(body.verification.state, 'verified');
});

test('malformed percent-encoding in the id yields the NOT_FOUND envelope', async (t) => {
  const baseUrl = await startServer(t);
  const { response, body } = await request(baseUrl, '/facilities/%E0%A4%A');
  assert.equal(response.status, 404);
  assert.equal(body.error.code, 'NOT_FOUND');
});
