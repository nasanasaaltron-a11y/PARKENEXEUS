import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { createApp } from '../../src/app.js';
import { requestJson, startTestServer } from './helpers.js';

test('every response carries the required CORS headers and no credentials header', async (t) => {
  const baseUrl = await startTestServer(t);

  for (const path of ['/health', '/facilities', '/facilities?bbox=bad', '/facilities/nope']) {
    const { response } = await requestJson(baseUrl, path);
    assert.equal(
      response.headers.get('access-control-allow-origin'),
      'http://localhost:3000',
      path,
    );
    assert.equal(response.headers.get('access-control-allow-methods'), 'GET, OPTIONS', path);
    assert.equal(response.headers.get('access-control-allow-headers'), 'Content-Type', path);
    assert.match(response.headers.get('vary') ?? '', /Origin/, path);
    assert.equal(response.headers.get('access-control-allow-credentials'), null, path);
  }
});

test('OPTIONS returns 204 with CORS headers and no body', async (t) => {
  const baseUrl = await startTestServer(t);
  const { response, body } = await requestJson(baseUrl, '/facilities', { method: 'OPTIONS' });

  assert.equal(response.status, 204);
  assert.equal(response.headers.get('access-control-allow-origin'), 'http://localhost:3000');
  assert.equal(response.headers.get('access-control-allow-methods'), 'GET, OPTIONS');
  assert.equal(body, null);
});

test('non-GET methods return 405 METHOD_NOT_ALLOWED', async (t) => {
  const baseUrl = await startTestServer(t);

  for (const [path, method] of [
    ['/health', 'POST'],
    ['/facilities', 'POST'],
    ['/facilities/fac_verified_berlin', 'DELETE'],
  ]) {
    const { response, body } = await requestJson(baseUrl, path, { method });
    assert.equal(response.status, 405, `${method} ${path}`);
    assert.equal(body.error.code, 'METHOD_NOT_ALLOWED');
  }
});

test('unknown routes return 404 NOT_FOUND', async (t) => {
  const baseUrl = await startTestServer(t);

  for (const path of ['/', '/nope', '/facilities/', '/facilities/a/b']) {
    const { response, body } = await requestJson(baseUrl, path);
    assert.equal(response.status, 404, path);
    assert.equal(body.error.code, 'NOT_FOUND', path);
  }
});

test('an unexpected store error becomes 500 INTERNAL without internal details', async (t) => {
  const explodingStore = {
    queryFacilities() {
      throw new Error('boom at C:\\secret\\path');
    },
    getFacility() {
      return null;
    },
    dataMode() {
      return 'demo';
    },
  };
  const baseUrl = await startTestServer(t, explodingStore);

  const { response, body } = await requestJson(baseUrl, '/facilities');
  assert.equal(response.status, 500);
  assert.deepEqual(body, {
    error: { code: 'INTERNAL', message: 'Internal server error' },
  });
  const serialized = JSON.stringify(body);
  assert.ok(!serialized.includes('boom'));
  assert.ok(!serialized.includes('secret'));
});

test('CORS headers are present on 405 and 500 responses', async (t) => {
  const baseUrl = await startTestServer(t);

  const methodNotAllowed = await requestJson(baseUrl, '/facilities', { method: 'POST' });
  assert.equal(methodNotAllowed.response.status, 405);

  const explodingStore = {
    queryFacilities() {
      throw new Error('boom');
    },
    getFacility() {
      return null;
    },
    dataMode() {
      return 'demo';
    },
  };
  const brokenUrl = await startTestServer(t, explodingStore);
  const internal = await requestJson(brokenUrl, '/facilities');
  assert.equal(internal.response.status, 500);

  for (const [label, response] of [
    ['405', methodNotAllowed.response],
    ['500', internal.response],
  ]) {
    assert.equal(
      response.headers.get('access-control-allow-origin'),
      'http://localhost:3000',
      label,
    );
    assert.equal(response.headers.get('access-control-allow-methods'), 'GET, OPTIONS', label);
    assert.equal(response.headers.get('access-control-allow-headers'), 'Content-Type', label);
    assert.match(response.headers.get('vary') ?? '', /Origin/, label);
    assert.equal(response.headers.get('access-control-allow-credentials'), null, label);
  }
});

function rawHttpRequest(baseUrl, payload) {
  const { hostname, port } = new URL(baseUrl);
  return new Promise((resolve, reject) => {
    const socket = net.connect(Number(port), hostname, () => {
      socket.write(payload);
    });
    let data = '';
    socket.setEncoding('utf8');
    socket.on('data', (chunk) => {
      data += chunk;
    });
    socket.on('end', () => resolve(data));
    socket.on('error', reject);
    socket.setTimeout(2000, () => {
      socket.destroy();
      reject(new Error('raw request timed out'));
    });
  });
}

test('a malformed request target returns 400 with the error envelope, not 500', async (t) => {
  const baseUrl = await startTestServer(t);
  const raw = await rawHttpRequest(
    baseUrl,
    'GET http://[ HTTP/1.0\r\nHost: localhost\r\n\r\n',
  );

  const [statusLine, ...rest] = raw.split('\r\n\r\n');
  assert.match(statusLine, /^HTTP\/1\.1 400/);
  const body = JSON.parse(rest.join('\r\n\r\n'));
  assert.deepEqual(Object.keys(body), ['error']);
  assert.deepEqual(Object.keys(body.error).sort(), ['code', 'message']);
  assert.equal(body.error.code, 'INVALID_REQUEST');
  assert.equal(typeof body.error.message, 'string');
  assert.ok(body.error.message.length > 0);
});

test('createApp rejects a missing store', () => {
  assert.throws(() => createApp({}), TypeError);
  assert.throws(() => createApp({ store: {} }), TypeError);
});
