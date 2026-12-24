// Synthetic incident fixtures for the C2a backend tests.
// Images are generated in-process with sharp; no real photos and no network.

import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import sharp from 'sharp';

import { createEmptyRepositoryState, createRepository } from '../../src/repository.js';
import { createLocalEvidenceStorage } from '../../src/private-storage.js';
import { createIncidentService } from '../../src/incident-service.js';

export const TEST_NOW_MS = Date.parse('2026-12-23T12:00:00.000Z');
export const TEST_CAPTURED_AT = '2026-12-23T11:55:00.000Z';
export const TEST_CENTER = { lat: 21.1456, lon: 79.0816 };

export function createIncidentHarness({
  nowMs = TEST_NOW_MS,
  freshnessWindowMinutes = 90,
  clusterMinReports = 3,
} = {}) {
  const initial = createEmptyRepositoryState();
  initial.organizations = [
    { orgId: 'org_a', name: 'Nagpur Operator A [TEST]', kind: 'operator', status: 'active' },
    { orgId: 'org_b', name: 'Nagpur Operator B [TEST]', kind: 'operator', status: 'active' },
    { orgId: 'org_cur', name: 'Independent Curators [TEST]', kind: 'curator', status: 'active' },
  ];
  initial.users = [
    { userId: 'usr_op_a', orgId: 'org_a', role: 'operator', displayName: 'Op A', tokenSha256: 'a'.repeat(64), status: 'active' },
    { userId: 'usr_op_b', orgId: 'org_b', role: 'operator', displayName: 'Op B', tokenSha256: 'b'.repeat(64), status: 'active' },
    { userId: 'usr_cur_1', orgId: 'org_cur', role: 'curator', displayName: 'Curator 1', tokenSha256: 'c'.repeat(64), status: 'active' },
    { userId: 'usr_cur_2', orgId: 'org_cur', role: 'curator', displayName: 'Curator 2', tokenSha256: 'd'.repeat(64), status: 'active' },
  ];
  const repo = createRepository({ initialState: initial });
  const storageRoot = mkdtempSync(join(tmpdir(), 'parkenexeus-incidents-'));
  const storage = createLocalEvidenceStorage({ rootDir: storageRoot });

  let currentNowMs = nowMs;
  const service = createIncidentService({
    repo,
    storage,
    now: () => currentNowMs,
    freshnessWindowMinutes,
    clusterMinReports,
  });

  const actors = {
    opA: { userId: 'usr_op_a', orgId: 'org_a', orgName: 'Nagpur Operator A [TEST]', role: 'operator', displayName: 'Op A' },
    opB: { userId: 'usr_op_b', orgId: 'org_b', orgName: 'Nagpur Operator B [TEST]', role: 'operator', displayName: 'Op B' },
    curator1: { userId: 'usr_cur_1', orgId: 'org_cur', orgName: 'Independent Curators [TEST]', role: 'curator', displayName: 'Curator 1' },
    curator2: { userId: 'usr_cur_2', orgId: 'org_cur', orgName: 'Independent Curators [TEST]', role: 'curator', displayName: 'Curator 2' },
  };

  return {
    repo,
    storage,
    storageRoot,
    service,
    actors,
    nowMs: () => currentNowMs,
    setNowMs: (value) => {
      currentNowMs = value;
    },
  };
}

export async function makeTestPng(width = 96, height = 96) {
  return sharp({
    create: { width, height, channels: 3, background: { r: 180, g: 60, b: 60 } },
  })
    .png()
    .toBuffer();
}

export async function makeTestJpeg(width = 96, height = 96) {
  return sharp({
    create: { width, height, channels: 3, background: { r: 60, g: 120, b: 180 } },
  })
    .jpeg()
    .toBuffer();
}

export async function makeTestJpegWithExif(width = 96, height = 96) {
  return sharp({
    create: { width, height, channels: 3, background: { r: 90, g: 140, b: 90 } },
  })
    .jpeg()
    .withExif({ IFD0: { Copyright: 'synthetic-test-exif' } })
    .toBuffer();
}

export function newNonce(prefix = 'nonce') {
  return `${prefix}-${randomBytes(8).toString('hex')}`;
}

export async function submitTestIncident(service, actor, overrides = {}) {
  const png = overrides.png ?? (await makeTestPng());
  const payload = {
    problemType: 'illegal_parking',
    location: { ...TEST_CENTER, accuracyMeters: 12 },
    description: 'Synthetic fixture: vehicle blocking a gate',
    capturedAt: TEST_CAPTURED_AT,
    photos: [{ dataBase64: png.toString('base64') }],
    ...overrides.payload,
  };
  return service.submitIncident(actor, payload, overrides.nonce ?? newNonce('submit'));
}
