import test from 'node:test';
import assert from 'node:assert/strict';

import {
  BUILDING_HEIGHT_PROVENANCE,
  LOCAL_ODBL_FALLBACK,
  NAGPUR_3D_NEIGHBOURHOODS,
  OPENFREEMAP_LIBERTY,
  TERRARIUM_DEM,
  classifyBuildingHeight,
  resolveMapProviderState,
  summarizeBuildingHeights,
  validateDemProviderConfig,
  validateMapProviderConfig,
} from '../../src/map-provider.js';

test('validateMapProviderConfig accepts keyless OpenFreeMap Liberty and rejects keys, HTTP, or clickwrap', () => {
  const valid = validateMapProviderConfig(OPENFREEMAP_LIBERTY);
  assert.equal(valid.ok, true);
  assert.equal(valid.origin, 'https://tiles.openfreemap.org');

  assert.equal(
    validateMapProviderConfig({ ...OPENFREEMAP_LIBERTY, requiresKey: true }).ok,
    false,
  );
  assert.equal(
    validateMapProviderConfig({ ...OPENFREEMAP_LIBERTY, requiresClickwrapAcceptance: true }).ok,
    false,
  );
  assert.equal(
    validateMapProviderConfig({
      ...OPENFREEMAP_LIBERTY,
      styleUrl: 'http://tiles.openfreemap.org/styles/liberty',
    }).ok,
    false,
  );
  assert.equal(
    validateMapProviderConfig({
      ...OPENFREEMAP_LIBERTY,
      styleUrl: 'https://tiles.openfreemap.org/styles/liberty?key=abc',
    }).ok,
    false,
  );
  assert.equal(
    validateMapProviderConfig({
      ...OPENFREEMAP_LIBERTY,
      styleUrl: 'https://evil.example.com/style.json',
    }).ok,
    false,
  );
});

test('resolveMapProviderState transitions cleanly between online vector map and local ODbL fallback', () => {
  const loading = resolveMapProviderState({ onlineCapable: true, webglSupported: true, styleLoaded: false });
  assert.equal(loading.mode, 'online_vector');
  assert.equal(loading.isLiveOnline, false);

  const live = resolveMapProviderState({ onlineCapable: true, webglSupported: true, styleLoaded: true });
  assert.equal(live.mode, 'online_vector');
  assert.equal(live.isLiveOnline, true);
  assert.match(live.statusLabel, /OPENFREEMAP LIBERTY/);

  const offline = resolveMapProviderState({ onlineCapable: false });
  assert.equal(offline.mode, 'local_fallback');
  assert.equal(offline.isLiveOnline, false);

  const noWebgl = resolveMapProviderState({ webglSupported: false });
  assert.equal(noWebgl.mode, 'local_fallback');

  const timedOut = resolveMapProviderState({ timedOut: true });
  assert.equal(timedOut.mode, 'local_fallback');

  const errored = resolveMapProviderState({ loadError: 'HTTP 503' });
  assert.equal(errored.mode, 'local_fallback');
});

test('validateDemProviderConfig and NAGPUR_3D_NEIGHBOURHOODS validate keyless DEM & 3D defaults', () => {
  const demValid = validateDemProviderConfig(TERRARIUM_DEM);
  assert.equal(demValid.ok, true);
  assert.equal(demValid.origin, 'https://s3.amazonaws.com');
  assert.equal(validateDemProviderConfig({ ...TERRARIUM_DEM, requiresKey: true }).ok, false);
  assert.equal(
    validateDemProviderConfig({ ...TERRARIUM_DEM, tileUrl: 'http://s3.amazonaws.com/{z}/{x}/{y}.png' }).ok,
    false,
  );
  assert.ok(OPENFREEMAP_LIBERTY.default3dZoom >= 15);
  assert.ok(NAGPUR_3D_NEIGHBOURHOODS.length >= 3);
  for (const n of NAGPUR_3D_NEIGHBOURHOODS) {
    assert.ok(n.zoom3d >= 14, '3D zoom must exceed building-3d minzoom');
    assert.ok(n.pitch3d >= 45 && n.pitch3d <= 70);
  }
});

test('classifyBuildingHeight exposes exactly three honest provenance states', () => {
  assert.equal(classifyBuildingHeight(30).state, 'provider_height');
  assert.equal(classifyBuildingHeight(5.01).state, 'provider_height');
  assert.equal(classifyBuildingHeight('12').state, 'provider_height');
  assert.equal(classifyBuildingHeight(5).state, 'provider_default_estimate');
  assert.equal(classifyBuildingHeight(1).state, 'provider_default_estimate');
  assert.equal(classifyBuildingHeight(0).state, 'no_height_data');
  assert.equal(classifyBuildingHeight(-4).state, 'no_height_data');
  assert.equal(classifyBuildingHeight(undefined).state, 'no_height_data');
  assert.equal(classifyBuildingHeight(null).state, 'no_height_data');
  assert.equal(classifyBuildingHeight('not-a-number').state, 'no_height_data');

  const states = Object.values(BUILDING_HEIGHT_PROVENANCE).map((entry) => entry.state);
  assert.deepEqual(new Set(states), new Set(['provider_height', 'provider_default_estimate', 'no_height_data']));

  // No label may claim a measured height.
  for (const entry of Object.values(BUILDING_HEIGHT_PROVENANCE)) {
    assert.equal(/measured/i.test(entry.label), false, entry.label);
    assert.match(entry.label, /unverified|unconfirmed|no height data/i);
  }
});

test('summarizeBuildingHeights counts the three states and keeps the max provider value', () => {
  const summary = summarizeBuildingHeights([12, 5, 0, undefined, 30, 2]);
  assert.equal(summary.total, 6);
  assert.equal(summary.providerHeight, 2);
  assert.equal(summary.providerDefaultEstimate, 2);
  assert.equal(summary.noHeightData, 2);
  assert.equal(summary.maxProviderHeightMeters, 30);

  const empty = summarizeBuildingHeights();
  assert.equal(empty.total, 0);
  assert.equal(empty.maxProviderHeightMeters, null);
});

test('height provenance helpers perform no network I/O', () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => {
    throw new Error('network disabled in test');
  };
  try {
    const classification = classifyBuildingHeight(18);
    const summary = summarizeBuildingHeights([18, 5, 0]);
    assert.equal(classification.state, 'provider_height');
    assert.equal(summary.providerHeight, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('provider and fallback attribution stay exact and keyless', () => {
  assert.equal(
    OPENFREEMAP_LIBERTY.attribution,
    'OpenFreeMap © OpenMapTiles · Data from OpenStreetMap (ODbL)',
  );
  assert.match(LOCAL_ODBL_FALLBACK.attribution, /OpenStreetMap contributors/);
  assert.equal(OPENFREEMAP_LIBERTY.requiresKey, false);
  assert.equal(TERRARIUM_DEM.requiresKey, false);
});
