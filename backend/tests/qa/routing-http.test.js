// QA routing/HTTP tests derived from docs/API_CONTRACT.md (endpoints, error
// codes, CORS requirements in the Conventions section).

import test from 'node:test';
import assert from 'node:assert/strict';
import { createQaStore, request, startServer, verifiedRecord } from './helpers.js';

function assertCors(response, label) {
  assert.equal(response.headers.get('access-control-allow-origin'), 'http://localhost:3000', label);
  assert.match(response.headers.get('vary') ?? '', /\bOrigin\b/i, label);
  assert.equal(response.headers.get('access-control-allow-credentials'), null, label);
}

function assertErrorEnvelope(body, code, label) {
  assert.deepEqual(Object.keys(body), ['error'], label);
  assert.deepEqual(Object.keys(body.error).sort(), ['code', 'message'], label);
  assert.equal(body.error.code, code, label);
  assert.equal(typeof body.error.message, 'string', label);
  assert.ok(body.error.message.length > 0, label);
}

test('unknown routes return 404 NOT_FOUND with the shared error envelope', async (t) => {
  const baseUrl = await startServer(t);
  for (const path of ['/', '/nope', '/healthz', '/facilities/a/b', '/facilities/']) {
    const { response, body } = await request(baseUrl, path);
    assert.equal(response.status, 404, path);
    assertErrorEnvelope(body, 'NOT_FOUND', path);
  }
});

test('POST, PUT and DELETE return 405 METHOD_NOT_ALLOWED on every route family', async (t) => {
  const baseUrl = await startServer(t);
  for (const method of ['POST', 'PUT', 'DELETE']) {
    for (const path of ['/health', '/facilities', '/facilities/fac_qa_verified_berlin']) {
      const { response, body } = await request(baseUrl, path, { method });
      assert.equal(response.status, 405, `${method} ${path}`);
      assertErrorEnvelope(body, 'METHOD_NOT_ALLOWED', `${method} ${path}`);
    }
  }
});

test('CORS headers are present on 200, 400, 404 and 405 with no credentials header', async (t) => {
  const baseUrl = await startServer(t);
  const cases = [
    ['/health', undefined, 200],
    ['/facilities', undefined, 200],
    ['/facilities?bbox=bad', undefined, 400],
    ['/facilities/nope', undefined, 404],
    ['/facilities', { method: 'POST' }, 405],
  ];
  for (const [path, init, status] of cases) {
    const { response } = await request(baseUrl, path, init);
    assert.equal(response.status, status, path);
    assertCors(response, path);
  }
});

test('OPTIONS preflight returns 204 with CORS headers and no body', async (t) => {
  const baseUrl = await startServer(t);
  const { response, body } = await request(baseUrl, '/facilities', { method: 'OPTIONS' });
  assert.equal(response.status, 204);
  assertCors(response, 'OPTIONS /facilities');
  assert.equal(body, null);
});

test('list responses use the contract JSON content type and meta shape', async (t) => {
  const baseUrl = await startServer(t, createQaStore({ facilities: [verifiedRecord()] }));
  const { response, body } = await request(baseUrl, '/facilities');
  assert.equal(response.status, 200);
  const contentType = response.headers.get('content-type') ?? '';
  assert.match(contentType, /^application\/json/);
  assert.match(contentType, /charset=utf-8/);
  assert.deepEqual(Object.keys(body).sort(), ['items', 'meta']);
  assert.deepEqual(Object.keys(body.meta).sort(), [
    'demoIncluded',
    'generatedAt',
    'returned',
    'total',
  ]);
  assert.equal(typeof body.meta.total, 'number');
  assert.equal(typeof body.meta.returned, 'number');
  assert.equal(body.meta.demoIncluded, false);
  assert.ok(!Number.isNaN(Date.parse(body.meta.generatedAt)));
});

test('GET /health reports demo data mode when only synthetic data is loaded', async (t) => {
  const baseUrl = await startServer(t, createQaStore());
  const { response, body } = await request(baseUrl, '/health');
  assert.equal(response.status, 200);
  assert.equal(body.status, 'ok');
  assert.equal(body.service, 'parkenexeus-api');
  assert.equal(body.version, '0.1.0');
  assert.equal(body.dataMode, 'demo');
  assert.ok(!Number.isNaN(Date.parse(body.timestamp)));
});

test('GET /health reports licensed data mode when a verified licensed record is loaded', async (t) => {
  const baseUrl = await startServer(t, createQaStore({ facilities: [verifiedRecord()] }));
  const { body } = await request(baseUrl, '/health');
  assert.equal(body.dataMode, 'licensed');
});
