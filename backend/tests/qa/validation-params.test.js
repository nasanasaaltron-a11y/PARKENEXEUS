// QA query-parameter tests derived from docs/API_CONTRACT.md (bbox, limit,
// locality, includeDemo rules and the INVALID_BBOX / INVALID_LIMIT errors).

import test from 'node:test';
import assert from 'node:assert/strict';
import { createQaStore, demoRecord, request, startServer } from './helpers.js';

function bboxQuery(bbox, extra = '') {
  return `/facilities?bbox=${encodeURIComponent(bbox)}${extra}`;
}

test('bbox with min greater than max is rejected', async (t) => {
  const baseUrl = await startServer(t);
  for (const bbox of ['10,0,5,10', '0,20,10,10']) {
    const { response, body } = await request(baseUrl, bboxQuery(bbox));
    assert.equal(response.status, 400, bbox);
    assert.equal(body.error.code, 'INVALID_BBOX', bbox);
  }
});

test('bbox with NaN, non-finite or malformed components is rejected', async (t) => {
  const baseUrl = await startServer(t);
  const invalid = [
    'NaN,0,1,1',
    '0,NaN,1,1',
    'Infinity,0,1,1',
    '0,0,-Infinity,1',
    '1,2,3',
    '1,2,3,4,5',
    '1,2,,4',
    'abc,0,1,1',
  ];
  for (const bbox of invalid) {
    const { response, body } = await request(baseUrl, bboxQuery(bbox));
    assert.equal(response.status, 400, bbox);
    assert.equal(body.error.code, 'INVALID_BBOX', bbox);
  }
});

test('bbox accepts the exact world boundaries and rejects values just outside', async (t) => {
  const baseUrl = await startServer(t);
  for (const bbox of ['-180,-90,180,90', '180,90,180,90', '-180,-90,-180,-90']) {
    const { response } = await request(baseUrl, bboxQuery(bbox));
    assert.equal(response.status, 200, bbox);
  }
  for (const bbox of [
    '-180.0001,-90,180,90',
    '-180,-90,180.0001,90',
    '-180,-90.0001,180,90',
    '-180,-90,180,90.0001',
  ]) {
    const { response, body } = await request(baseUrl, bboxQuery(bbox));
    assert.equal(response.status, 400, bbox);
    assert.equal(body.error.code, 'INVALID_BBOX', bbox);
  }
});

test('bbox filtering is inclusive at the exact coordinate boundaries', async (t) => {
  const baseUrl = await startServer(
    t,
    createQaStore({
      demoFacilities: [
        demoRecord({ id: 'fac_qa_corner_ne', latitude: 90, longitude: 180 }),
        demoRecord({ id: 'fac_qa_corner_sw', latitude: -90, longitude: -180 }),
      ],
    }),
  );

  const ne = await request(baseUrl, bboxQuery('180,90,180,90', '&includeDemo=true'));
  assert.deepEqual(ne.body.items.map((item) => item.id), ['fac_qa_corner_ne']);

  const sw = await request(baseUrl, bboxQuery('-180,-90,-180,-90', '&includeDemo=true'));
  assert.deepEqual(sw.body.items.map((item) => item.id), ['fac_qa_corner_sw']);

  const world = await request(baseUrl, bboxQuery('-180,-90,180,90', '&includeDemo=true'));
  assert.deepEqual(world.body.items.map((item) => item.id).sort(), [
    'fac_qa_corner_ne',
    'fac_qa_corner_sw',
  ]);
});

test('limit rejects abc, 0 and 201 and accepts the 1 and 200 boundaries', async (t) => {
  const baseUrl = await startServer(t);
  for (const limit of ['abc', '0', '201']) {
    const { response, body } = await request(baseUrl, `/facilities?limit=${limit}`);
    assert.equal(response.status, 400, limit);
    assert.equal(body.error.code, 'INVALID_LIMIT', limit);
  }
  for (const limit of ['1', '200']) {
    const { response } = await request(baseUrl, `/facilities?limit=${limit}`);
    assert.equal(response.status, 200, limit);
  }
});

test('the default limit is 50 and meta.total counts matches before the limit', async (t) => {
  const demoFacilities = Array.from({ length: 60 }, (_, index) =>
    demoRecord({
      id: `fac_qa_bulk_${String(index).padStart(3, '0')}`,
      locality: 'Bulk City',
    }),
  );
  const baseUrl = await startServer(t, createQaStore({ demoFacilities }));

  const byDefault = await request(baseUrl, '/facilities?includeDemo=true');
  assert.equal(byDefault.body.items.length, 50);
  assert.equal(byDefault.body.meta.total, 60);
  assert.equal(byDefault.body.meta.returned, 50);

  const capped = await request(baseUrl, '/facilities?includeDemo=true&limit=200');
  assert.equal(capped.body.items.length, 60);
  assert.equal(capped.body.meta.total, 60);
  assert.equal(capped.body.meta.returned, 60);
});

test('locality matches case-insensitively as a substring', async (t) => {
  const baseUrl = await startServer(
    t,
    createQaStore({
      demoFacilities: [demoRecord({ id: 'fac_qa_loc_1', locality: 'Example Town' })],
    }),
  );
  const { body } = await request(baseUrl, '/facilities?includeDemo=true&locality=example');
  assert.deepEqual(body.items.map((item) => item.id), ['fac_qa_loc_1']);
});

test('a locality longer than 100 chars is never silently ignored', async (t) => {
  const locality100 = 'X'.repeat(100);
  const baseUrl = await startServer(
    t,
    createQaStore({
      demoFacilities: [demoRecord({ id: 'fac_qa_locality_long', locality: locality100 })],
    }),
  );

  const atMax = await request(baseUrl, `/facilities?includeDemo=true&locality=${locality100}`);
  assert.equal(atMax.response.status, 200);
  assert.deepEqual(atMax.body.items.map((item) => item.id), ['fac_qa_locality_long']);

  const overMax = 'X'.repeat(101);
  const { response, body } = await request(
    baseUrl,
    `/facilities?includeDemo=true&locality=${overMax}`,
  );
  // The contract states "max 100 chars" but defines no locality error code, so
  // both 400 and a literal substring match are acceptable. What is never
  // acceptable: dropping the filter (returning unfiltered records) or crashing.
  if (response.status === 200) {
    for (const item of body.items) {
      assert.ok(item.locality.toLowerCase().includes(overMax.toLowerCase()), item.id);
    }
  } else {
    assert.equal(response.status, 400);
    assert.equal(typeof body.error?.code, 'string');
  }
});
