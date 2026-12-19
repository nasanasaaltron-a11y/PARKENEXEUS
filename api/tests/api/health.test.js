import test from 'node:test';
import assert from 'node:assert/strict';
import { startTestServer, requestJson } from './helpers.js';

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
