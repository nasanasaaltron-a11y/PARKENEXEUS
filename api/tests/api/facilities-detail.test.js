import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createFixtureStore,
  requestJson,
  startTestServer,
  unverifiedRecord,
} from './helpers.js';

test('detail of an existing facility returns 200 and unknown id returns 404 NOT_FOUND', async (t) => {
  const baseUrl = await startTestServer(t);

  const found = await requestJson(baseUrl, '/facilities/fac_verified_berlin');
  assert.equal(found.response.status, 200);
  assert.equal(found.body.id, 'fac_verified_berlin');
  assert.equal(found.body.isDemo, false);
  assert.equal(found.body.verification.state, 'verified');

  const missing = await requestJson(baseUrl, '/facilities/does-not-exist');
  assert.equal(missing.response.status, 404);
  assert.deepEqual(missing.body, {
    error: { code: 'NOT_FOUND', message: 'Facility not found' },
  });
});

test('demo record is returned by id and stays labelled', async (t) => {
  const baseUrl = await startTestServer(t);

  const { response, body } = await requestJson(baseUrl, '/facilities/fac_demo_berlin');
  assert.equal(response.status, 200);
  assert.equal(body.isDemo, true);
  assert.ok(body.displayName.startsWith('[DEMO DATA]'));
  assert.equal(body.verification.state, 'demo');
});

test('unverified record is indistinguishable from an unknown id', async (t) => {
  const store = createFixtureStore({
    facilities: [unverifiedRecord({ id: 'fac_unverified_secret' })],
  });
  const baseUrl = await startTestServer(t, store);

  const unverified = await requestJson(baseUrl, '/facilities/fac_unverified_secret');
  const unknown = await requestJson(baseUrl, '/facilities/fac_totally_unknown');

  assert.equal(unverified.response.status, 404);
  assert.equal(unknown.response.status, 404);
  assert.deepEqual(unverified.body, unknown.body);
});

test('malformed percent-encoding in the id is treated as not found', async (t) => {
  const baseUrl = await startTestServer(t);
  const { response, body } = await requestJson(baseUrl, '/facilities/%E0%A4%A');
  assert.equal(response.status, 404);
  assert.equal(body.error.code, 'NOT_FOUND');
});
