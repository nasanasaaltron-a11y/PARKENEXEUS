import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseBbox,
  parseIncludeDemo,
  parseLimit,
  parseLocality,
} from '../../src/validate.js';
import { requestJson, startTestServer } from './helpers.js';

const invalidBboxes = [
  '1,2,3', // wrong arity
  '1,2,3,abc', // NaN component
  '1,2,,4', // empty component
  '10,10,5,20', // minLon > maxLon
  '0,20,10,10', // minLat > maxLat
  '200,0,201,10', // longitude out of range
  '0,-91,10,10', // latitude out of range
  '0,0,10,91',
  'Infinity,0,10,10',
];

test('invalid bbox values return 400 INVALID_BBOX', async (t) => {
  const baseUrl = await startTestServer(t);

  for (const bbox of invalidBboxes) {
    const { response, body } = await requestJson(
      baseUrl,
      `/facilities?bbox=${encodeURIComponent(bbox)}`,
    );
    assert.equal(response.status, 400, bbox);
    assert.equal(body.error.code, 'INVALID_BBOX', bbox);
    assert.deepEqual(Object.keys(body.error).sort(), ['code', 'message']);
    assert.equal(typeof body.error.message, 'string');
  }
});

test('valid bbox forms are accepted', async (t) => {
  const baseUrl = await startTestServer(t);
  for (const bbox of ['-180,-90,180,90', '13.0,52.0,13.8,52.8', '-0.5,-0.5,0.5,0.5']) {
    const { response, body } = await requestJson(
      baseUrl,
      `/facilities?bbox=${encodeURIComponent(bbox)}`,
    );
    assert.equal(response.status, 200, bbox);
    assert.ok(Array.isArray(body.items));
  }
});

test('invalid limit values return 400 INVALID_LIMIT', async (t) => {
  const baseUrl = await startTestServer(t);

  for (const limit of ['0', '201', 'abc', '1.5', '-1', '1e2']) {
    const { response, body } = await requestJson(baseUrl, `/facilities?limit=${limit}`);
    assert.equal(response.status, 400, limit);
    assert.equal(body.error.code, 'INVALID_LIMIT', limit);
    assert.deepEqual(Object.keys(body.error).sort(), ['code', 'message']);
  }
});

test('boundary limit values 1 and 200 are accepted', async (t) => {
  const baseUrl = await startTestServer(t);
  for (const limit of ['1', '200']) {
    const { response } = await requestJson(baseUrl, `/facilities?limit=${limit}`);
    assert.equal(response.status, 200, limit);
  }
});

test('parsers: bbox defaults and exact object', () => {
  assert.deepEqual(parseBbox(null), { ok: true, value: null });
  assert.deepEqual(parseBbox(''), { ok: true, value: null });
  assert.deepEqual(parseBbox('1,2,3,4'), {
    ok: true,
    value: { minLon: 1, minLat: 2, maxLon: 3, maxLat: 4 },
  });
  assert.equal(parseBbox('1,2,3').ok, false);
  assert.equal(parseBbox('1,2,3').code, 'INVALID_BBOX');
});

test('parsers: limit default and range', () => {
  assert.deepEqual(parseLimit(null), { ok: true, value: 50 });
  assert.deepEqual(parseLimit(''), { ok: true, value: 50 });
  assert.deepEqual(parseLimit('200'), { ok: true, value: 200 });
  assert.equal(parseLimit('0').ok, false);
  assert.equal(parseLimit('201').ok, false);
  assert.equal(parseLimit('abc').ok, false);
});

test('parsers: locality and includeDemo', () => {
  assert.deepEqual(parseLocality(null), { ok: true, value: null });
  assert.deepEqual(parseLocality('  '), { ok: true, value: null });
  assert.deepEqual(parseLocality(' Berlin '), { ok: true, value: 'Berlin' });
  assert.deepEqual(parseIncludeDemo('true'), { ok: true, value: true });
  assert.deepEqual(parseIncludeDemo('TRUE'), { ok: true, value: false });
  assert.deepEqual(parseIncludeDemo(undefined), { ok: true, value: false });
});
