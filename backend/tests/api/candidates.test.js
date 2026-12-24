import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createCandidateStore } from '../../src/candidates.js';
import { validateBasemapCollection } from '../../src/basemap.js';
import { isCandidatesEndpointEnabled } from '../../src/security.js';
import { GET as getCandidates } from '../../../app/api/candidates/route.js';
import { GET as getPublicFacilities } from '../../../app/api/facilities/route.js';

const DATA_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'data');

test('raw Nagpur OSM Overpass snapshots (10,751B parking & 1.29MB basemap) match separate SHA-256 and byte counts', () => {
  const rawParkingBuf = readFileSync(join(DATA_DIR, 'raw', 'nagpur-osm-parking.overpass.json'));
  const catalog = JSON.parse(readFileSync(join(DATA_DIR, 'candidates.nagpur.json'), 'utf8'));

  assert.equal(rawParkingBuf.length, 10751);
  assert.equal(rawParkingBuf.length, catalog.metadata.rawBytes);
  assert.equal(
    createHash('sha256').update(rawParkingBuf).digest('hex'),
    catalog.metadata.rawSha256,
  );
  assert.equal(catalog.metadata.license, 'ODbL-1.0');
  assert.equal(catalog.candidates.length, 35);

  const rawBasemapBuf = readFileSync(join(DATA_DIR, 'raw', 'nagpur-basemap.overpass.json'));
  const basemap = JSON.parse(readFileSync(join(DATA_DIR, 'nagpur.basemap.json'), 'utf8'));
  assert.equal(rawBasemapBuf.length, 1293090);
  assert.equal(rawBasemapBuf.length, basemap.metadata.rawBytes);
  assert.equal(
    createHash('sha256').update(rawBasemapBuf).digest('hex'),
    basemap.metadata.rawSha256,
  );
});

test('Nagpur ODbL basemap passes validation and covers all 35 OSM parking candidates', () => {
  const catalog = JSON.parse(readFileSync(join(DATA_DIR, 'candidates.nagpur.json'), 'utf8'));
  const basemapRaw = JSON.parse(readFileSync(join(DATA_DIR, 'nagpur.basemap.json'), 'utf8'));
  const basemap = validateBasemapCollection(basemapRaw);

  assert.equal(basemap.ok, true);
  assert.equal(basemap.metadata.license, 'ODbL-1.0');
  const [minLon, minLat, maxLon, maxLat] = basemap.metadata.bounds;

  for (const c of catalog.candidates) {
    assert.ok(
      c.longitude >= minLon && c.longitude <= maxLon && c.latitude >= minLat && c.latitude <= maxLat,
      `${c.id} outside basemap bounds`,
    );
  }
});

test('createCandidateStore deduplicates, preserves unknown availability, and never infers consent', () => {
  const catalog = JSON.parse(readFileSync(join(DATA_DIR, 'candidates.nagpur.json'), 'utf8'));
  const dupCatalog = {
    ...catalog,
    candidates: [...catalog.candidates, catalog.candidates[0]],
  };
  const store = createCandidateStore(dupCatalog);
  assert.equal(store.count(), 35);

  const res = store.queryCandidates({
    limit: 100,
    refPoint: { latitude: 21.1498, longitude: 79.0806 },
  });
  assert.equal(res.items.length, 35);
  for (const item of res.items) {
    assert.equal(item.status, 'candidate_unverified');
    assert.equal(item.operatorVerified, false);
    assert.equal(item.availability.state, 'unknown');
    assert.equal(item.availability.spacesFree, null);
    assert.equal(item.source.license, 'ODbL-1.0');
    assert.equal(typeof item.distanceMeters, 'number');
  }
});

test('isCandidatesEndpointEnabled defaults OFF in production and /api/candidates enforces 403 when disabled', async () => {
  assert.equal(isCandidatesEndpointEnabled({ NODE_ENV: 'production' }), false);
  assert.equal(
    isCandidatesEndpointEnabled({ NODE_ENV: 'production', ENABLE_RESEARCH_CANDIDATES: 'true' }),
    true,
  );
  assert.equal(isCandidatesEndpointEnabled({ NODE_ENV: 'development' }), true);

  const prevNodeEnv = process.env.NODE_ENV;
  const prevFlag = process.env.ENABLE_RESEARCH_CANDIDATES;
  try {
    process.env.NODE_ENV = 'production';
    delete process.env.ENABLE_RESEARCH_CANDIDATES;
    const blockedRes = await getCandidates(new Request('http://localhost/api/candidates'));
    assert.equal(blockedRes.status, 403);
    const blockedBody = await blockedRes.json();
    assert.equal(blockedBody.error.code, 'CANDIDATES_DISABLED');

    process.env.ENABLE_RESEARCH_CANDIDATES = 'true';
    const pubRes = await getPublicFacilities(new Request('http://localhost/api/facilities'));
    assert.equal(pubRes.status, 200);
    assert.equal((await pubRes.json()).items.length, 0);

    const candRes = await getCandidates(
      new Request('http://localhost/api/candidates?refLat=21.1498&refLon=79.0806&limit=10'),
    );
    assert.equal(candRes.status, 200);
    const candBody = await candRes.json();
    assert.equal(candBody.items.length, 10);
    assert.equal(candBody.meta.total, 35);

    const badRes = await getCandidates(new Request('http://localhost/api/candidates?bbox=invalid'));
    assert.equal(badRes.status, 400);
    assert.equal((await badRes.json()).error.code, 'INVALID_BBOX');
  } finally {
    process.env.NODE_ENV = prevNodeEnv;
    if (prevFlag === undefined) delete process.env.ENABLE_RESEARCH_CANDIDATES;
    else process.env.ENABLE_RESEARCH_CANDIDATES = prevFlag;
  }
});
