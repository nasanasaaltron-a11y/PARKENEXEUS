// Basemap adapter tests: licence/geometry validation, landmark categorization,
// and the honest no-height state of the local ODbL fallback. No network is used.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  LOCAL_FALLBACK_BUILDING_HEIGHT_LABEL,
  ROAD_HIERARCHY,
  classifyLandmark,
  resolveRoadStyle,
  summarizeLocalBuildingHeights,
  validateBasemapCollection,
} from '../../src/basemap.js';

const REAL_BASEMAP_PATH = resolve(process.cwd(), 'backend/data/nagpur.basemap.json');

function syntheticBasemap(overrides = {}) {
  return {
    type: 'FeatureCollection',
    metadata: {
      sourceName: 'Synthetic OSM fixture',
      license: 'ODbL-1.0',
      attribution: '© OpenStreetMap contributors',
      retrievedAt: '2026-12-23T00:00:00.000Z',
      bounds: [79.0, 21.0, 79.2, 21.2],
      sha256: 'a'.repeat(64),
      ...overrides.metadata,
    },
    features: overrides.features ?? [
      {
        type: 'Feature',
        properties: { kind: 'place', place: 'suburb', name: 'Sitabuldi' },
        geometry: { type: 'Point', coordinates: [79.08, 21.14] },
      },
      {
        type: 'Feature',
        properties: { kind: 'road', highway: 'trunk', name: 'NH-44' },
        geometry: {
          type: 'LineString',
          coordinates: [
            [79.05, 21.1],
            [79.09, 21.14],
          ],
        },
      },
      {
        type: 'Feature',
        properties: { kind: 'building', heightMeters: null },
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [79.05, 21.1],
              [79.06, 21.1],
              [79.06, 21.11],
              [79.05, 21.1],
            ],
          ],
        },
      },
    ],
  };
}

test('validateBasemapCollection accepts a licensed closed-geometry fixture', () => {
  const result = validateBasemapCollection(syntheticBasemap());
  assert.equal(result.ok, true);
  assert.equal(result.reason, null);
  assert.equal(result.metadata.license, 'ODbL-1.0');
  assert.equal(result.features.length, 3);
});

test('validateBasemapCollection fails closed on licence, geometry, bounds and metadata defects', () => {
  assert.equal(
    validateBasemapCollection(syntheticBasemap({ metadata: { license: 'proprietary' } })).ok,
    false,
  );
  assert.equal(
    validateBasemapCollection(
      syntheticBasemap({
        metadata: { sha256: undefined },
      }),
    ).ok,
    false,
  );

  const unclosed = syntheticBasemap();
  unclosed.features[2].geometry.coordinates[0].pop();
  assert.equal(validateBasemapCollection(unclosed).ok, false);

  const outOfBounds = syntheticBasemap();
  outOfBounds.features[0].geometry.coordinates = [10, 10];
  assert.equal(validateBasemapCollection(outOfBounds).ok, false);

  assert.equal(validateBasemapCollection({ type: 'FeatureCollection', features: [] }).ok, false);
});

test('the real Nagpur ODbL extract validates and carries zero building heights', () => {
  const raw = JSON.parse(readFileSync(REAL_BASEMAP_PATH, 'utf8'));
  const validated = validateBasemapCollection(raw);
  assert.equal(validated.ok, true);
  assert.equal(validated.metadata.license, 'ODbL-1.0');
  assert.match(validated.metadata.attribution, /OpenStreetMap contributors/);

  const heightState = summarizeLocalBuildingHeights(validated.features);
  assert.ok(heightState.totalBuildings > 0, 'extract must contain building footprints');
  assert.equal(heightState.taggedHeightBuildings, 0, 'extract must not invent building heights');
  assert.equal(heightState.state, 'no_height_data');
  assert.equal(heightState.label, LOCAL_FALLBACK_BUILDING_HEIGHT_LABEL);
  assert.equal(heightState.hasMeasuredHeights, false);
  assert.equal(heightState.extrusionAvailable, false);
});

test('summarizeLocalBuildingHeights never offers extrusion or measured heights', () => {
  const empty = summarizeLocalBuildingHeights([]);
  assert.equal(empty.state, 'no_height_data');
  assert.equal(empty.label, LOCAL_FALLBACK_BUILDING_HEIGHT_LABEL);

  const tagged = summarizeLocalBuildingHeights([
    { properties: { kind: 'building', heightMeters: null } },
    { properties: { kind: 'building', heightMeters: 12 } },
    { properties: { kind: 'road' } },
  ]);
  assert.equal(tagged.totalBuildings, 2);
  assert.equal(tagged.taggedHeightBuildings, 1);
  assert.equal(tagged.state, 'tagged_height_unverified');
  assert.equal(tagged.hasMeasuredHeights, false);
  assert.equal(tagged.extrusionAvailable, false);
  assert.equal(/3D extrusion/.test(tagged.label), true);
});

test('classifyLandmark categorizes only tags present on place nodes', () => {
  assert.equal(classifyLandmark({ place: 'suburb' }).category, 'district');
  assert.equal(classifyLandmark({ place: 'quarter' }).category, 'district');
  assert.equal(classifyLandmark({ place: 'neighbourhood' }).category, 'neighbourhood');

  assert.equal(classifyLandmark({ place: 'suburb', amenity: 'bus_station' }).category, 'transit');
  assert.equal(classifyLandmark({ place: 'suburb', amenity: 'hospital' }).category, 'hospital');
  assert.equal(classifyLandmark({ place: 'suburb', amenity: 'marketplace' }).category, 'market');
  assert.equal(classifyLandmark({ place: 'suburb', amenity: 'government' }).category, 'government');

  assert.equal(classifyLandmark({ place: 'island' }), null);
  assert.equal(classifyLandmark({}), null);
  assert.equal(classifyLandmark(null), null);

  for (const props of [
    { place: 'suburb' },
    { place: 'neighbourhood' },
    { amenity: 'bus_station' },
    { amenity: 'hospital' },
    { amenity: 'marketplace' },
    { amenity: 'government' },
  ]) {
    const landmark = classifyLandmark(props);
    assert.match(landmark.label, /\S/);
    assert.match(landmark.color, /^#[0-9a-f]{6}$/i);
  }
});

test('road hierarchy ranks major roads above minor roads', () => {
  assert.ok(ROAD_HIERARCHY.trunk.rank > ROAD_HIERARCHY.primary.rank);
  assert.ok(ROAD_HIERARCHY.primary.rank > ROAD_HIERARCHY.secondary.rank);
  assert.ok(ROAD_HIERARCHY.secondary.rank > ROAD_HIERARCHY.tertiary.rank);

  const widths = ['trunk', 'primary', 'secondary', 'tertiary'].map((highway) =>
    Number(ROAD_HIERARCHY[highway].width),
  );
  assert.deepEqual(widths, [...widths].sort((a, b) => b - a));

  assert.equal(resolveRoadStyle('unknown'), ROAD_HIERARCHY.tertiary);
  assert.equal(resolveRoadStyle(undefined), ROAD_HIERARCHY.tertiary);

  const drawOrder = ['tertiary', 'trunk', 'secondary', 'primary'].sort(
    (a, b) => resolveRoadStyle(a).rank - resolveRoadStyle(b).rank,
  );
  assert.equal(drawOrder.at(-1), 'trunk', 'trunk roads must draw last (on top)');
});

test('basemap helpers perform no network I/O', () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => {
    throw new Error('network disabled in test');
  };
  try {
    const validated = validateBasemapCollection(syntheticBasemap());
    assert.equal(validated.ok, true);
    assert.equal(classifyLandmark({ place: 'suburb' }).category, 'district');
    assert.equal(summarizeLocalBuildingHeights(validated.features).extrusionAvailable, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
