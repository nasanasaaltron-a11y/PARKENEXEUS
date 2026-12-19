import test from 'node:test';
import assert from 'node:assert/strict';
import { createFixtureStore, demoRecord, requestJson, startTestServer, verifiedRecord } from './helpers.js';

test('GET /health returns 200 with the required fields', async (t) => {
  const baseUrl = await startTestServer(t);
  const { response, body } = await requestJson(baseUrl, '/health');

  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /^application\/json/);
  assert.deepEqual(Object.keys(body).sort(), [
    'dataMode',
    'service',
    'status',
    'timestamp',
    'version',
  ]);
  assert.equal(body.status, 'ok');
  assert.equal(body.service, 'parkenexeus-api');
  assert.equal(body.version, '0.1.0');
  assert.ok(!Number.isNaN(Date.parse(body.timestamp)), 'timestamp must be ISO 8601');
  assert.ok(['demo', 'licensed'].includes(body.dataMode));
});

test('dataMode is licensed with a verified licensed record and demo otherwise', async (t) => {
  const licensedUrl = await startTestServer(
    t,
    createFixtureStore({ facilities: [verifiedRecord()] }),
  );
  const licensed = await requestJson(licensedUrl, '/health');
  assert.equal(licensed.body.dataMode, 'licensed');

  const demoUrl = await startTestServer(
    t,
    createFixtureStore({ facilities: [], demoFacilities: [demoRecord()] }),
  );
  const demo = await requestJson(demoUrl, '/health');
  assert.equal(demo.body.dataMode, 'demo');
});
