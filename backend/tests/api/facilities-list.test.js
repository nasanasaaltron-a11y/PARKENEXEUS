import test from 'node:test';
import assert from 'node:assert/strict';
import { createStore } from '../../src/store.js';
import {
  OBSERVED_AT,
  createFixtureStore,
  curatorAuthFor,
  demoRecord,
  requestJson,
  startTestServer,
  verifiedRecord,
} from './helpers.js';

test('public list excludes demo records and records that are not fully verified', async (t) => {
  const invariantViolation = verifiedRecord({
    id: 'fac_verified_missing_authorization',
    verification: {
      state: 'verified',
      sourceRight: true,
      operatorAuthorization: false,
      conditionsVerified: true,
      evidence: [{ type: 'license', reference: 'tests/license' }],
      verifiedAt: '2026-12-19T14:00:00.000Z',
    },
  });
  const store = createFixtureStore({
    facilities: [verifiedRecord(), invariantViolation],
  });
  const baseUrl = await startTestServer(t, store);

  const { response, body } = await requestJson(baseUrl, '/facilities');

  assert.equal(response.status, 200);
  assert.deepEqual(
    body.items.map((item) => item.id),
    ['fac_verified_berlin'],
  );
  assert.equal(body.meta.demoIncluded, false);
  assert.equal(body.meta.total, 1);
  assert.equal(body.meta.returned, 1);
  assert.ok(!Number.isNaN(Date.parse(body.meta.generatedAt)));
});

test('includeDemo=true adds labelled demo records and sets meta.demoIncluded', async (t) => {
  const baseUrl = await startTestServer(t);

  const publicResponse = await requestJson(baseUrl, '/facilities');
  assert.ok(publicResponse.body.items.every((item) => item.isDemo === false));
  assert.equal(publicResponse.body.meta.demoIncluded, false);

  const { response, body } = await requestJson(baseUrl, '/facilities?includeDemo=true');
  assert.equal(response.status, 200);

  const demoItems = body.items.filter((item) => item.isDemo);
  assert.equal(demoItems.length, 2);
  for (const item of demoItems) {
    assert.equal(item.isDemo, true);
    assert.ok(item.displayName.startsWith('[DEMO DATA]'), item.displayName);
  }
  assert.equal(body.meta.demoIncluded, true);
  assert.equal(body.meta.total, 4);

  const literal = await requestJson(baseUrl, '/facilities?includeDemo=TRUE');
  assert.equal(literal.body.meta.demoIncluded, false);
  assert.ok(literal.body.items.every((item) => item.isDemo === false));
});

test('valid bbox filters by coordinates, inclusive of the edges', async (t) => {
  const baseUrl = await startTestServer(t);

  const berlin = await requestJson(baseUrl, '/facilities?bbox=13.0,52.0,13.8,52.8');
  assert.deepEqual(
    berlin.body.items.map((item) => item.id),
    ['fac_verified_berlin'],
  );

  const berlinWithDemo = await requestJson(
    baseUrl,
    '/facilities?bbox=13.0,52.0,13.8,52.8&includeDemo=true',
  );
  assert.deepEqual(
    berlinWithDemo.body.items.map((item) => item.id).sort(),
    ['fac_demo_berlin', 'fac_verified_berlin'],
  );

  const sanFrancisco = await requestJson(
    baseUrl,
    '/facilities?bbox=-122.5,37.7,-122.3,37.8&includeDemo=true',
  );
  assert.deepEqual(
    sanFrancisco.body.items.map((item) => item.id),
    ['fac_demo_sanfrancisco'],
  );

  const exactPoint = await requestJson(baseUrl, '/facilities?bbox=13.405,52.52,13.405,52.52');
  assert.deepEqual(
    exactPoint.body.items.map((item) => item.id),
    ['fac_verified_berlin'],
  );

  const emptyArea = await requestJson(baseUrl, '/facilities?bbox=0,0,1,1&includeDemo=true');
  assert.deepEqual(emptyArea.body.items, []);
  assert.equal(emptyArea.body.meta.total, 0);
});

test('unknown and stale availability never expose a current spacesFree', async (t) => {
  const v = verifiedRecord();
  const store = createStore({
    facilities: [v],
    authorizations: [curatorAuthFor(v)],
    now: () => Date.parse(OBSERVED_AT) + 60_000,
    demoFacilities: [
      demoRecord({
        id: 'fac_demo_stale',
        availability: {
          state: 'stale',
          spacesFree: 7,
          spacesTotal: 50,
          source: 'Old sensor',
          observedAt: '2026-12-10T08:00:00.000Z',
        },
      }),
      demoRecord({
        id: 'fac_demo_unknown',
        availability: {
          state: 'unknown',
          spacesFree: 3,
          spacesTotal: 50,
          source: null,
          observedAt: null,
        },
      }),
      demoRecord({
        id: 'fac_demo_known',
        availability: {
          state: 'known',
          spacesFree: 42,
          spacesTotal: 50,
          source: 'Sensor',
          observedAt: '2026-12-19T13:45:00.000Z',
        },
      }),
    ],
  });
  const baseUrl = await startTestServer(t, store);

  const { body } = await requestJson(baseUrl, '/facilities?includeDemo=true');
  const byId = new Map(body.items.map((item) => [item.id, item]));

  for (const id of ['fac_demo_stale', 'fac_demo_unknown']) {
    const item = byId.get(id);
    assert.ok(item, id);
    assert.notEqual(item.availability.state, 'known');
    assert.equal(item.availability.spacesFree, null);
    assert.deepEqual(Object.keys(item.availability).sort(), [
      'observedAt',
      'source',
      'spacesFree',
      'spacesTotal',
      'state',
    ]);
  }
  assert.equal(byId.get('fac_demo_stale').availability.state, 'stale');
  assert.equal(byId.get('fac_demo_stale').availability.spacesTotal, 50);
  assert.equal(byId.get('fac_demo_unknown').availability.state, 'unknown');
  assert.equal(byId.get('fac_demo_known').availability.state, 'known');
  assert.equal(byId.get('fac_demo_known').availability.spacesFree, 42);
});

test('every record carries source attribution, retrievedAt and a disclaimer', async (t) => {
  const baseUrl = await startTestServer(t);
  const { body } = await requestJson(baseUrl, '/facilities?includeDemo=true');

  assert.ok(body.items.length > 0);
  for (const item of body.items) {
    assert.equal(typeof item.source.attribution, 'string');
    assert.ok(item.source.attribution.length > 0);
    assert.ok(!Number.isNaN(Date.parse(item.source.retrievedAt)), item.source.retrievedAt);
    assert.equal(typeof item.disclaimer, 'string');
    assert.ok(item.disclaimer.length > 0);
  }
});

test('responses contain no personal-data fields', async (t) => {
  const baseUrl = await startTestServer(t);
  const { body } = await requestJson(baseUrl, '/facilities?includeDemo=true');

  const expectedTopLevel = [
    'address',
    'availability',
    'conditions',
    'disclaimer',
    'displayName',
    'facilityType',
    'id',
    'isDemo',
    'latitude',
    'locality',
    'longitude',
    'name',
    'operator',
    'source',
    'verification',
  ];
  const expectedNested = {
    operator: ['authorizationVerified', 'name'],
    verification: [
      'conditionsVerified',
      'evidence',
      'operatorAuthorization',
      'sourceRight',
      'state',
      'verifiedAt',
    ],
    availability: ['observedAt', 'source', 'spacesFree', 'spacesTotal', 'state'],
    source: ['attribution', 'license', 'name', 'retrievedAt', 'url'],
  };

  const personalKey = /email|phone|contact|owner|person|customer|user|passport|ssn|iban|card|ip[_-]?address/i;
  const collectKeys = (value, keys = []) => {
    if (Array.isArray(value)) {
      for (const entry of value) collectKeys(entry, keys);
    } else if (value !== null && typeof value === 'object') {
      for (const [key, entry] of Object.entries(value)) {
        keys.push(key);
        collectKeys(entry, keys);
      }
    }
    return keys;
  };

  for (const item of body.items) {
    assert.deepEqual(Object.keys(item).sort(), expectedTopLevel);
    for (const [field, keys] of Object.entries(expectedNested)) {
      assert.deepEqual(Object.keys(item[field]).sort(), keys, field);
    }
    for (const evidence of item.verification.evidence) {
      assert.deepEqual(Object.keys(evidence).sort(), ['reference', 'type']);
    }
  }

  const allKeys = collectKeys(body);
  assert.deepEqual(
    allKeys.filter((key) => personalKey.test(key)),
    [],
  );
});

test('locality matches case-insensitively and limit caps items but not meta.total', async (t) => {
  const baseUrl = await startTestServer(t);

  const berlin = await requestJson(baseUrl, '/facilities?locality=berl');
  assert.deepEqual(
    berlin.body.items.map((item) => item.id),
    ['fac_verified_berlin'],
  );

  const upper = await requestJson(baseUrl, '/facilities?locality=BERLIN&includeDemo=true');
  assert.deepEqual(
    upper.body.items.map((item) => item.id).sort(),
    ['fac_demo_berlin', 'fac_verified_berlin'],
  );

  const limited = await requestJson(baseUrl, '/facilities?limit=1');
  assert.equal(limited.body.items.length, 1);
  assert.equal(limited.body.meta.total, 2);
  assert.equal(limited.body.meta.returned, 1);

  const defaultLimit = await requestJson(baseUrl, '/facilities');
  assert.equal(defaultLimit.body.items.length, 2);

  const emptyLocality = await requestJson(baseUrl, '/facilities?locality=');
  assert.equal(emptyLocality.body.items.length, 2);
});

test('a verified-state record flagged isDemo is never public', async (t) => {
  const store = createStore({
    facilities: [verifiedRecord({ id: 'fac_verified_but_demo', isDemo: true })],
  });
  const baseUrl = await startTestServer(t, store);

  const { response, body } = await requestJson(baseUrl, '/facilities');
  assert.equal(response.status, 200);
  assert.deepEqual(body.items, []);
});

test('known availability without an integer spacesFree is downgraded to unknown', async (t) => {
  const observedAt = '2026-12-19T13:45:00.000Z';
  const knownRecord = (id, spacesFree) =>
    demoRecord({
      id,
      availability: {
        state: 'known',
        spacesFree,
        spacesTotal: 10,
        source: 'Sensor',
        observedAt,
      },
    });
  const store = createStore({
    demoFacilities: [
      knownRecord('fac_demo_known_null', null),
      knownRecord('fac_demo_known_float', 1.5),
      knownRecord('fac_demo_known_string', '7'),
      knownRecord('fac_demo_known_valid', 0),
    ],
  });
  const baseUrl = await startTestServer(t, store);

  const { body } = await requestJson(baseUrl, '/facilities?includeDemo=true');
  const byId = new Map(body.items.map((item) => [item.id, item]));

  for (const id of ['fac_demo_known_null', 'fac_demo_known_float', 'fac_demo_known_string']) {
    assert.equal(byId.get(id).availability.state, 'unknown', id);
    assert.equal(byId.get(id).availability.spacesFree, null, id);
  }
  assert.equal(byId.get('fac_demo_known_valid').availability.state, 'known');
  assert.equal(byId.get('fac_demo_known_valid').availability.spacesFree, 0);
});

test('demo records always get the [DEMO DATA] label even if the file omits it', async (t) => {
  const store = createStore({
    demoFacilities: [demoRecord({ id: 'fac_demo_unlabelled', displayName: 'Unprefixed synthetic lot' })],
  });
  const baseUrl = await startTestServer(t, store);

  const { body } = await requestJson(baseUrl, '/facilities?includeDemo=true');
  assert.equal(body.items.length, 1);
  assert.equal(body.items[0].isDemo, true);
  assert.ok(body.items[0].displayName.startsWith('[DEMO DATA] '));
});
