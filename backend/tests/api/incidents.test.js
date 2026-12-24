// C2a incident evidence workflow tests. All photos are synthetic in-test images;
// no network, no real credentials, no real database (Postgres is mocked).

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';

import {
  MAX_PHOTO_BYTES,
  MAX_PHOTO_SIDE,
  containsForeignPayload,
  detectImageFormat,
  inspectAndSanitizePhoto,
} from '../../src/incident-images.js';
import { createIncidentService } from '../../src/incident-service.js';
import { createLocalEvidenceStorage } from '../../src/private-storage.js';
import { reconcileEvidenceStorage } from '../../src/evidence-reconcile.js';
import {
  CLUSTER_ACTIVITY_LABELS,
  DEFAULT_FRESHNESS_WINDOW_MINUTES,
  buildIncidentClusters,
  freshnessLabelFor,
  encodeGeohash,
  normalizeRedactionBoxes,
  renderIncidentExport,
  resolveClusterMinReports,
  resolveFreshnessWindowMinutes,
} from '../../src/incidents.js';
import { createPostgresRepository } from '../../src/postgres-repository.js';
import {
  TEST_CAPTURED_AT,
  TEST_CENTER,
  TEST_NOW_MS,
  createIncidentHarness,
  makeTestJpeg,
  makeTestJpegWithExif,
  makeTestPng,
  newNonce,
  submitTestIncident,
} from './incident-fixtures.js';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function harness(t, options) {
  const h = createIncidentHarness(options);
  t.after(() => rmSync(h.storageRoot, { recursive: true, force: true }));
  return h;
}

function isCode(status, code) {
  return (err) => {
    assert.equal(err.status, status, err.message);
    assert.equal(err.code, code, err.message);
    return true;
  };
}

async function approve(h, reportId, actor = h.actors.curator1, boxes = []) {
  const report = await h.service.getIncident(actor, reportId);
  const redactions = report.photos.map((photo) => ({ photoId: photo.photoId, boxes }));
  return h.service.reviewIncident(actor, reportId, { decision: 'approved', redactions }, newNonce('review'));
}

// ---------------------------------------------------------------------------
// Upload validation
// ---------------------------------------------------------------------------

test('upload validation rejects non-JPEG/PNG, polyglots, malformed images, and bad dimensions', async () => {
  assert.equal(detectImageFormat(await makeTestPng()), 'png');
  assert.equal(detectImageFormat(await makeTestJpeg()), 'jpeg');

  const rejectedByMagic = [
    Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
    Buffer.from('<!doctype html><html><body>not an image</body></html>'),
    Buffer.from('%PDF-1.4\n%fake'),
    Buffer.concat([Buffer.from([0x00, 0x00, 0x00, 0x18]), Buffer.from('ftypheic0000')]),
    Buffer.from('MZ\u0090\u0000executable'),
  ];
  for (const buffer of rejectedByMagic) {
    const result = await inspectAndSanitizePhoto(buffer);
    assert.equal(result.ok, false);
    assert.equal(result.code, 'UNSUPPORTED_PHOTO_FORMAT');
  }

  const png = await makeTestPng();
  const polyglot = Buffer.concat([png, Buffer.from('\n%PDF-1.4 embedded')]);
  assert.equal(containsForeignPayload(polyglot), true);
  const polyglotResult = await inspectAndSanitizePhoto(polyglot);
  assert.equal(polyglotResult.code, 'POLYGLOT_PHOTO');

  const malformed = Buffer.concat([PNG_SIGNATURE, Buffer.from('not-a-real-png-body')]);
  assert.equal((await inspectAndSanitizePhoto(malformed)).code, 'MALFORMED_PHOTO');

  const truncatedJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
  assert.equal((await inspectAndSanitizePhoto(truncatedJpeg)).code, 'UNSUPPORTED_PHOTO_FORMAT');

  assert.equal((await inspectAndSanitizePhoto(Buffer.alloc(0))).code, 'INVALID_PHOTO');
  assert.equal(
    (await inspectAndSanitizePhoto(Buffer.alloc(10 * 1024 * 1024 + 1))).code,
    'PHOTO_TOO_LARGE',
  );
  assert.equal((await inspectAndSanitizePhoto(await makeTestPng(32, 32))).code, 'PHOTO_DIMENSIONS');
  assert.equal(
    (await inspectAndSanitizePhoto(await makeTestPng(MAX_PHOTO_SIDE + 8, 64))).code,
    'PHOTO_DIMENSIONS',
  );
});

test('service submission validation rejects bad types, location, capture time, photos, and base64', async (t) => {
  const h = harness(t);
  const png = (await makeTestPng()).toString('base64');

  await assert.rejects(
    () =>
      h.service.submitIncident(
        h.actors.opA,
        {
          problemType: 'vandalism',
          location: { ...TEST_CENTER, accuracyMeters: 10 },
          description: 'x',
          capturedAt: TEST_CAPTURED_AT,
          photos: [{ dataBase64: png }],
        },
        newNonce(),
      ),
    isCode(400, 'INVALID_PROBLEM_TYPE'),
  );

  await assert.rejects(
    () =>
      h.service.submitIncident(
        h.actors.opA,
        {
          problemType: 'illegal_parking',
          location: { lat: TEST_CENTER.lat, lon: TEST_CENTER.lon },
          description: 'x',
          capturedAt: TEST_CAPTURED_AT,
          photos: [{ dataBase64: png }],
        },
        newNonce(),
      ),
    isCode(400, 'INVALID_LOCATION'),
  );

  await assert.rejects(
    () =>
      h.service.submitIncident(
        h.actors.opA,
        {
          problemType: 'illegal_parking',
          location: { ...TEST_CENTER, accuracyMeters: 12 },
          description: 'x',
          capturedAt: new Date(TEST_NOW_MS + 30 * 60_000).toISOString(),
          photos: [{ dataBase64: png }],
        },
        newNonce(),
      ),
    isCode(400, 'INVALID_CAPTURED_AT'),
  );

  await assert.rejects(
    () =>
      h.service.submitIncident(
        h.actors.opA,
        {
          problemType: 'illegal_parking',
          location: { ...TEST_CENTER, accuracyMeters: 12 },
          description: 'line\u0000break',
          capturedAt: TEST_CAPTURED_AT,
          photos: [{ dataBase64: png }],
        },
        newNonce(),
      ),
    isCode(400, 'INVALID_DESCRIPTION'),
  );

  await assert.rejects(
    () =>
      h.service.submitIncident(
        h.actors.opA,
        {
          problemType: 'illegal_parking',
          location: { ...TEST_CENTER, accuracyMeters: 12 },
          description: 'x',
          capturedAt: TEST_CAPTURED_AT,
          photos: [],
        },
        newNonce(),
      ),
    isCode(400, 'INVALID_PHOTOS'),
  );

  await assert.rejects(
    () =>
      h.service.submitIncident(
        h.actors.opA,
        {
          problemType: 'illegal_parking',
          location: { ...TEST_CENTER, accuracyMeters: 12 },
          description: 'x',
          capturedAt: TEST_CAPTURED_AT,
          photos: [{ dataBase64: '!!!!' }],
        },
        newNonce(),
      ),
    isCode(400, 'INVALID_PHOTOS'),
  );

  await assert.rejects(
    () =>
      h.service.submitIncident(
        h.actors.opA,
        {
          problemType: 'illegal_parking',
          location: { ...TEST_CENTER, accuracyMeters: 12 },
          description: 'x',
          capturedAt: TEST_CAPTURED_AT,
          photos: [
            { dataBase64: png },
            { dataBase64: png },
          ],
        },
        newNonce(),
      ),
    isCode(400, 'DUPLICATE_PHOTO'),
  );

  // A nonce is mandatory for writes (same contract as the existing workflow routes).
  await assert.rejects(
    () =>
      h.service.submitIncident(
        h.actors.opA,
        {
          problemType: 'illegal_parking',
          location: { ...TEST_CENTER, accuracyMeters: 12 },
          description: 'x',
          capturedAt: TEST_CAPTURED_AT,
          photos: [{ dataBase64: png }],
        },
        null,
      ),
    isCode(400, 'INVALID_NONCE'),
  );
});

// ---------------------------------------------------------------------------
// Private storage, sanitization, and tenant isolation
// ---------------------------------------------------------------------------

test('originals are private, metadata-stripped, tenant-scoped, and absent from API views', async (t) => {
  const h = harness(t);
  const withExif = await makeTestJpegWithExif();
  assert.ok((await sharp(withExif).metadata()).exif, 'fixture must actually carry EXIF');

  const incident = await h.service.submitIncident(
    h.actors.opA,
    {
      problemType: 'blocked_access',
      location: { ...TEST_CENTER, accuracyMeters: 8 },
      description: 'Synthetic fixture: gate blocked',
      capturedAt: TEST_CAPTURED_AT,
      photos: [{ dataBase64: withExif.toString('base64') }],
    },
    newNonce('submit'),
  );

  const serialized = JSON.stringify(incident);
  assert.equal(serialized.includes('originals/'), false);
  assert.equal(serialized.includes('redacted/'), false);
  assert.equal(serialized.includes('reporterId'), false);
  assert.equal(serialized.includes('reviewerId'), false);
  assert.equal(serialized.includes('usr_op_a'), false);

  const internal = await h.repo.getIncidentReportData({
    actor: h.actors.curator1,
    reportId: incident.reportId,
  });
  const photo = internal.photos[0];
  assert.match(photo.originalKey, /^originals\/[a-f0-9]{2}\/[a-f0-9]{64}\.jpg$/);
  const originalBytes = await h.storage.get(photo.originalKey);
  const storedMeta = await sharp(originalBytes).metadata();
  assert.equal(storedMeta.exif, undefined, 'stored original must have EXIF stripped');

  const served = await h.service.readPhoto(h.actors.opA, incident.reportId, photo.photoId, 'original');
  assert.equal(Buffer.compare(served.bytes, originalBytes), 0);
  assert.equal(served.contentType, 'image/jpeg');

  await assert.rejects(
    () => h.service.readPhoto(h.actors.opB, incident.reportId, photo.photoId, 'original'),
    isCode(404, 'NOT_FOUND'),
  );
  await assert.rejects(
    () => h.service.readPhoto(h.actors.curator1, incident.reportId, photo.photoId, 'redacted'),
    isCode(404, 'NOT_FOUND'),
  );
  await assert.rejects(
    () => h.service.getIncident(h.actors.opB, incident.reportId),
    isCode(404, 'NOT_FOUND'),
  );
  assert.equal((await h.service.getIncident(h.actors.curator1, incident.reportId)).reportId, incident.reportId);

  // Returned reports are clones: callers cannot mutate stored history.
  const first = await h.repo.getIncidentReportData({ actor: h.actors.curator1, reportId: incident.reportId });
  first.history[0].event = 'TAMPERED';
  const second = await h.repo.getIncidentReportData({ actor: h.actors.curator1, reportId: incident.reportId });
  assert.equal(second.history[0].event, 'SUBMITTED');
});

test('evidence storage adapter is content-addressed, staged, and path-traversal safe', async (t) => {
  const h = harness(t);
  await assert.rejects(() => h.storage.get('../package.json'), /Invalid evidence key/);
  await assert.rejects(() => h.storage.remove('originals/../../package.json'), /Invalid evidence key/);
  await assert.rejects(
    () => h.storage.exists(`originals/aa/${'a'.repeat(64)}.gif`),
    /Invalid evidence key/,
  );
  await assert.rejects(
    () => h.storage.put({ kind: 'evil', sha256: 'a'.repeat(64), ext: 'jpg', data: Buffer.from('x') }),
    /Invalid evidence kind/,
  );
  await assert.rejects(
    () =>
      h.storage.put({
        kind: 'originals',
        sha256: 'not-hex',
        ext: 'jpg',
        data: Buffer.from('x'),
      }),
    /Invalid content address/,
  );
  await assert.rejects(
    () =>
      h.storage.put({
        kind: 'redacted',
        sha256: 'a'.repeat(64),
        ext: 'jpg',
        data: Buffer.from('x'),
      }),
    /Redacted derivatives must be PNG/,
  );

  const handle = await h.storage.put({
    kind: 'originals',
    sha256: 'a'.repeat(64),
    ext: 'png',
    data: Buffer.from('x'),
  });
  assert.match(handle.key, /^originals\/aa\/a{64}\.png$/);
  assert.equal(await h.storage.exists(handle.key), false, 'staged objects are not committed');
  await assert.rejects(() => h.storage.get(handle.key));
  assert.equal((await h.storage.list({ area: 'staging' })).length, 1);

  const committed = await h.storage.commit(handle);
  assert.equal(committed.committed, true);
  assert.equal(await h.storage.exists(handle.key), true);
  assert.equal((await h.storage.get(handle.key)).toString(), 'x');
  assert.equal((await h.storage.list({ area: 'staging' })).length, 0);

  const again = await h.storage.put({
    kind: 'originals',
    sha256: 'a'.repeat(64),
    ext: 'png',
    data: Buffer.from('x'),
  });
  assert.equal((await h.storage.commit(again)).deduplicated, true);

  assert.equal(await h.storage.remove(handle.key), true);
  assert.equal(await h.storage.exists(handle.key), false);
});

// ---------------------------------------------------------------------------
// Redaction gate, separation of duties, history
// ---------------------------------------------------------------------------

test('approval and export are blocked until every photo has a redacted derivative', async (t) => {
  const h = harness(t);
  const incident = await submitTestIncident(h.service, h.actors.opA);
  const photoId = incident.photos[0].photoId;

  await assert.rejects(
    () =>
      h.service.reviewIncident(
        h.actors.curator1,
        incident.reportId,
        { decision: 'approved' },
        newNonce('review'),
      ),
    isCode(400, 'REDACTION_REQUIRED'),
  );
  await assert.rejects(
    () =>
      h.service.exportDraft(h.actors.curator1, incident.reportId, { nonce: newNonce('export') }),
    isCode(409, 'EXPORT_REQUIRES_APPROVAL'),
  );
  await assert.rejects(
    () =>
      h.service.reviewIncident(
        h.actors.curator1,
        incident.reportId,
        { decision: 'approved', redactions: [{ photoId, boxes: [{ x: 1.2, y: 0, width: 0.1, height: 0.1 }] }] },
        newNonce('review'),
      ),
    isCode(400, 'INVALID_REDACTION'),
  );
  await assert.rejects(
    () =>
      h.service.reviewIncident(
        h.actors.curator1,
        incident.reportId,
        { decision: 'approved', redactions: [{ photoId: 'pho_unknown', boxes: [] }] },
        newNonce('review'),
      ),
    isCode(400, 'REDACTION_REQUIRED'),
  );

  const approved = await approve(h, incident.reportId, h.actors.curator1, [
    { x: 0.2, y: 0.2, width: 0.2, height: 0.2 },
  ]);
  assert.equal(approved.review.status, 'approved');
  assert.equal(approved.photos[0].redacted, true);
  assert.deepEqual(approved.history.map((entry) => entry.event), ['SUBMITTED', 'REVIEW_APPROVED']);

  await assert.rejects(
    () =>
      h.service.reviewIncident(
        h.actors.curator1,
        incident.reportId,
        { decision: 'rejected', reason: 'late' },
        newNonce('review'),
      ),
    isCode(409, 'ALREADY_REVIEWED'),
  );

  const redacted = await h.service.readPhoto(
    h.actors.curator1,
    incident.reportId,
    photoId,
    'redacted',
  );
  assert.equal(redacted.contentType, 'image/png');
  assert.ok(redacted.bytes.length > 0);
});

test('separation of duties: a curator cannot review their own report, and rejection keeps history', async (t) => {
  const h = harness(t);
  const own = await submitTestIncident(h.service, h.actors.curator1);
  await assert.rejects(
    () =>
      h.service.reviewIncident(
        h.actors.curator1,
        own.reportId,
        { decision: 'rejected', reason: 'self' },
        newNonce('review'),
      ),
    isCode(403, 'SEPARATION_OF_DUTIES'),
  );

  const incident = await submitTestIncident(h.service, h.actors.opA);
  await assert.rejects(
    () =>
      h.service.reviewIncident(
        h.actors.curator1,
        incident.reportId,
        { decision: 'rejected' },
        newNonce('review'),
      ),
    isCode(400, 'INVALID_REASON'),
  );

  const rejected = await h.service.reviewIncident(
    h.actors.curator1,
    incident.reportId,
    { decision: 'rejected', reason: 'Not a parking obstruction [TEST]' },
    newNonce('review'),
  );
  assert.equal(rejected.review.status, 'rejected');
  assert.equal(rejected.review.reason, 'Not a parking obstruction [TEST]');
  assert.deepEqual(rejected.history.map((entry) => entry.event), ['SUBMITTED', 'REVIEW_REJECTED']);
  await assert.rejects(
    () =>
      h.service.exportDraft(h.actors.curator1, incident.reportId, { nonce: newNonce('export') }),
    isCode(409, 'EXPORT_REQUIRES_APPROVAL'),
  );
});

// ---------------------------------------------------------------------------
// Duplicate linking
// ---------------------------------------------------------------------------

test('duplicates link to a canonical report within the same cell/type/window and are never deleted', async (t) => {
  const h = harness(t);
  h.setNowMs(TEST_NOW_MS + 4 * 60 * 60_000);

  const baseCaptured = TEST_CAPTURED_AT;
  const first = await submitTestIncident(h.service, h.actors.opA, {
    payload: { capturedAt: baseCaptured },
  });
  const at90 = await submitTestIncident(h.service, h.actors.opA, {
    payload: { capturedAt: new Date(Date.parse(baseCaptured) + 90 * 60_000).toISOString() },
  });
  const at91 = await submitTestIncident(h.service, h.actors.opA, {
    payload: { capturedAt: new Date(Date.parse(baseCaptured) + 91 * 60_000).toISOString() },
  });
  const otherType = await submitTestIncident(h.service, h.actors.opA, {
    payload: { capturedAt: baseCaptured, problemType: 'double_parking' },
  });

  const approvedFirst = await approve(h, first.reportId);
  assert.equal(approvedFirst.review.status, 'approved');

  const duplicate = await approve(h, at90.reportId);
  assert.equal(duplicate.review.status, 'duplicate');
  assert.equal(duplicate.review.canonicalReportId, first.reportId);
  assert.ok(duplicate.history.some((entry) => entry.event === 'DUPLICATE_LINKED'));
  assert.equal((await h.service.getIncident(h.actors.opA, at90.reportId)).reportId, at90.reportId);

  assert.equal((await approve(h, at91.reportId)).review.status, 'approved');
  assert.equal((await approve(h, otherType.reportId)).review.status, 'approved');

  const clusters = await h.service.listClusters(h.actors.curator1);
  const cell = encodeGeohash(TEST_CENTER.lat, TEST_CENTER.lon, 7);
  const cluster = clusters.find((entry) => entry.cell === cell);
  assert.equal(cluster.reportCount, 3, 'duplicate must be excluded from the cluster');
  assert.equal(cluster.countsByProblemType.illegal_parking, 2);
  assert.equal(cluster.countsByProblemType.double_parking, 1);
});

// ---------------------------------------------------------------------------
// Freshness
// ---------------------------------------------------------------------------

test('freshness labels are exact at 59/60/90/120/121 minutes and windows clamp to 60..120', () => {
  const captured = '2026-12-23T10:00:00.000Z';
  const at = (minutes) => Date.parse(captured) + minutes * 60_000;

  assert.equal(freshnessLabelFor({ capturedAt: captured, nowMs: at(59) }).label, 'Fresh (<= 90 min)');
  assert.equal(freshnessLabelFor({ capturedAt: captured, nowMs: at(60) }).state, 'fresh');
  assert.equal(freshnessLabelFor({ capturedAt: captured, nowMs: at(90) }).state, 'fresh');
  const stale120 = freshnessLabelFor({ capturedAt: captured, nowMs: at(120) });
  assert.equal(stale120.state, 'stale');
  assert.equal(stale120.label, 'Stale (captured 120 min ago)');
  assert.equal(freshnessLabelFor({ capturedAt: captured, nowMs: at(121) }).state, 'stale');

  assert.equal(
    freshnessLabelFor({ capturedAt: captured, nowMs: at(120), windowMinutes: 120 }).state,
    'fresh',
  );
  assert.equal(
    freshnessLabelFor({ capturedAt: captured, nowMs: at(121), windowMinutes: 120 }).state,
    'stale',
  );
  assert.equal(freshnessLabelFor({ capturedAt: null, nowMs: at(1) }).label, 'Unknown capture time');
  assert.equal(freshnessLabelFor({ capturedAt: 'not-a-date', nowMs: at(1) }).state, 'unknown');
  assert.equal(
    freshnessLabelFor({ capturedAt: captured, nowMs: at(-30) }).state,
    'unknown',
    'materially future capture times are not live',
  );

  assert.equal(resolveFreshnessWindowMinutes(undefined), DEFAULT_FRESHNESS_WINDOW_MINUTES);
  assert.equal(resolveFreshnessWindowMinutes(30), 60);
  assert.equal(resolveFreshnessWindowMinutes(500), 120);
  assert.equal(resolveFreshnessWindowMinutes('75'), 75);
});

// ---------------------------------------------------------------------------
// Clustering
// ---------------------------------------------------------------------------

test('clustering keeps only approved non-duplicate aggregates at or above the threshold', async (t) => {
  const h = harness(t);
  const cell = encodeGeohash(21.1456, 79.0816, 7);
  const nowMs = Date.parse('2026-12-23T12:10:00.000Z');
  const capturedAt = '2026-12-23T12:00:00.000Z';

  const rows = [
    { geohash7: cell, problemType: 'illegal_parking', reviewStatus: 'approved', capturedAt, reviewedAt: '2026-12-23T12:00:00.000Z' },
    { geohash7: cell, problemType: 'illegal_parking', reviewStatus: 'approved', capturedAt, reviewedAt: '2026-12-23T12:05:00.000Z' },
    { geohash7: cell, problemType: 'obstruction', reviewStatus: 'approved', capturedAt, reviewedAt: '2026-12-23T12:06:00.000Z' },
    { geohash7: cell, problemType: 'obstruction', reviewStatus: 'pending', capturedAt },
    { geohash7: cell, problemType: 'obstruction', reviewStatus: 'rejected', capturedAt },
    { geohash7: cell, problemType: 'obstruction', reviewStatus: 'duplicate', canonicalReportId: 'inc_x', capturedAt },
  ];
  const clusters = buildIncidentClusters(rows, { nowMs });
  assert.equal(clusters.length, 1);
  assert.equal(clusters[0].reportCount, 3);
  assert.deepEqual(Object.keys(clusters[0]).sort(), [
    'cell',
    'centroid',
    'countsByProblemType',
    'freshReports',
    'historicalReports',
    'lastReviewedAt',
    'latestCaptureAgeMinutes',
    'latestCapturedAt',
    'reportCount',
    'state',
    'unknownCaptureTime',
  ]);
  assert.equal(clusters[0].lastReviewedAt, '2026-12-23T12:06:00.000Z');
  assert.equal(clusters[0].state, 'active_fresh');
  assert.equal(clusters[0].freshReports, 3);
  assert.equal(clusters[0].latestCaptureAgeMinutes, 10);
  assert.equal(JSON.stringify(clusters).includes('canonicalReportId'), false);
  assert.equal(JSON.stringify(clusters).includes('reviewStatus'), false);
  for (const forbidden of ['reporter', 'photo', 'description', 'originalKey']) {
    assert.equal(
      JSON.stringify(clusters).includes(forbidden),
      false,
      `clusters must stay aggregate-only (found ${forbidden})`,
    );
  }

  assert.equal(buildIncidentClusters(rows, { minReports: 2, nowMs }).length, 1);
  assert.equal(buildIncidentClusters(rows, { minReports: 1, nowMs }).length, 1);
  assert.equal(buildIncidentClusters(rows, { minReports: 1, nowMs })[0].reportCount, 3);
  assert.equal(resolveClusterMinReports(1), 2);
  assert.equal(resolveClusterMinReports(undefined), 3);

  // A two-report cell is excluded by default and included only when the threshold allows it.
  const twoRows = rows.filter((row) => row.reviewStatus === 'approved').slice(0, 2);
  assert.equal(buildIncidentClusters(twoRows, { nowMs }).length, 0);
  assert.equal(buildIncidentClusters(twoRows, { minReports: 2, nowMs }).length, 1);

  await assert.rejects(
    () => h.service.listClusters(h.actors.opA),
    isCode(403, 'FORBIDDEN'),
  );
});

test('cluster freshness boundaries at 59/60/90/120/121 minutes separate fresh from historical', () => {
  const nowMs = Date.parse('2026-12-23T12:00:00.000Z');
  const row = (minutes) => ({
    geohash7: 'te7u4m8',
    problemType: 'illegal_parking',
    reviewStatus: 'approved',
    capturedAt: new Date(nowMs - minutes * 60_000).toISOString(),
    reviewedAt: '2026-12-23T11:00:00.000Z',
  });
  const triple = (minutes) => [row(minutes), row(minutes), row(minutes)];

  for (const [minutes, field] of [
    [59, 'freshReports'],
    [60, 'freshReports'],
    [90, 'freshReports'],
    [120, 'historicalReports'],
    [121, 'historicalReports'],
  ]) {
    const [cluster] = buildIncidentClusters(triple(minutes), { nowMs, windowMinutes: 90 });
    assert.equal(cluster[field], 3, `${minutes} min`);
    assert.equal(cluster.state, field === 'freshReports' ? 'active_fresh' : 'historical');
  }

  assert.equal(
    buildIncidentClusters(triple(120), { nowMs, windowMinutes: 120 })[0].state,
    'active_fresh',
  );
  assert.equal(
    buildIncidentClusters(triple(121), { nowMs, windowMinutes: 120 })[0].state,
    'historical',
  );
});

test('mixed and unknown-only clusters expose explicit states and counts', () => {
  const nowMs = Date.parse('2026-12-23T12:00:00.000Z');
  const at = (minutes) => new Date(nowMs - minutes * 60_000).toISOString();
  const base = { geohash7: 'te7u4m8', problemType: 'obstruction', reviewStatus: 'approved' };

  const [mixed] = buildIncidentClusters(
    [
      { ...base, capturedAt: at(10) },
      { ...base, capturedAt: at(100) },
      { ...base, capturedAt: undefined },
    ],
    { nowMs, windowMinutes: 90 },
  );
  assert.equal(mixed.state, 'active_fresh');
  assert.equal(mixed.freshReports, 1);
  assert.equal(mixed.historicalReports, 1);
  assert.equal(mixed.unknownCaptureTime, 1);
  assert.equal(mixed.latestCapturedAt, at(10));
  assert.equal(mixed.latestCaptureAgeMinutes, 10);
  assert.equal(CLUSTER_ACTIVITY_LABELS[mixed.state], 'Active hotspot - fresh observations');

  const [historical] = buildIncidentClusters(
    [
      { ...base, capturedAt: at(100) },
      { ...base, capturedAt: at(110) },
      { ...base, capturedAt: undefined },
    ],
    { nowMs, windowMinutes: 90 },
  );
  assert.equal(historical.state, 'historical');
  assert.equal(historical.freshReports, 0);
  assert.equal(
    CLUSTER_ACTIVITY_LABELS[historical.state],
    'Historical hotspot - no fresh observations',
  );

  const [unknown] = buildIncidentClusters(
    [
      { ...base, capturedAt: undefined },
      { ...base, capturedAt: 'not-a-date' },
      { ...base },
    ],
    { nowMs, windowMinutes: 90 },
  );
  assert.equal(unknown.state, 'unknown');
  assert.equal(unknown.latestCapturedAt, null);
  assert.equal(unknown.latestCaptureAgeMinutes, null);
  assert.equal(CLUSTER_ACTIVITY_LABELS[unknown.state], 'Unknown capture time');
});

test('pending, rejected, and duplicate reports are excluded from every cluster category', () => {
  const nowMs = Date.parse('2026-12-23T12:00:00.000Z');
  const capturedAt = new Date(nowMs - 5 * 60_000).toISOString();
  const base = { geohash7: 'te7u4m8', problemType: 'illegal_parking', capturedAt };
  const [cluster] = buildIncidentClusters(
    [
      { ...base, reviewStatus: 'approved' },
      { ...base, reviewStatus: 'approved' },
      { ...base, reviewStatus: 'approved' },
      { ...base, reviewStatus: 'pending' },
      { ...base, reviewStatus: 'rejected' },
      { ...base, reviewStatus: 'duplicate', canonicalReportId: 'inc_x' },
    ],
    { nowMs },
  );
  assert.equal(cluster.reportCount, 3);
  assert.equal(cluster.freshReports, 3);
  assert.equal(cluster.historicalReports, 0);
  assert.equal(cluster.unknownCaptureTime, 0);
});

// ---------------------------------------------------------------------------
// Export
// ---------------------------------------------------------------------------

test('draft export is curator-only, audit-logged, redacted-only, and never includes originals', async (t) => {
  const h = harness(t);
  const incident = await submitTestIncident(h.service, h.actors.opA);

  await assert.rejects(
    () => h.service.exportDraft(h.actors.opA, incident.reportId, { nonce: newNonce('export') }),
    isCode(403, 'FORBIDDEN'),
  );

  const approved = await approve(h, incident.reportId, h.actors.curator1, [
    { x: 0.1, y: 0.1, width: 0.3, height: 0.2 },
  ]);
  assert.equal(approved.review.status, 'approved');

  const internal = await h.repo.getIncidentReportData({ actor: h.actors.curator1, reportId: incident.reportId });
  const photo = internal.photos[0];

  await assert.rejects(
    () => h.service.exportDraft(h.actors.curator1, incident.reportId),
    isCode(400, 'INVALID_NONCE'),
  );

  const draft = await h.service.exportDraft(h.actors.curator1, incident.reportId, {
    nonce: newNonce('export'),
  });
  assert.match(draft.exportId, /^exp_[a-z0-9-]+$/);
  assert.match(draft.markdown, /UNREVIEWED DRAFT/);
  assert.match(draft.markdown, /openstreetmap\.org/);
  assert.equal(draft.markdown.includes(photo.originalKey), false);
  assert.equal(draft.markdown.includes(photo.sha256), false);
  assert.equal(JSON.stringify(draft.json).includes(photo.originalKey), false);
  assert.equal(JSON.stringify(draft.json).includes(photo.sha256), false);
  assert.equal(draft.json.sent, false);
  assert.equal(draft.json.draft, true);
  assert.equal(draft.json.redactedEvidence[0].redactedSha256, photo.redactedSha256);
  assert.equal(draft.json.location.externalMapUrl, undefined);
  assert.match(draft.json.disclaimer, /Not sent/);

  const withExternal = await h.service.exportDraft(h.actors.curator1, incident.reportId, {
    includeExternalMapLink: true,
    nonce: newNonce('export'),
  });
  assert.match(withExternal.json.location.externalMapLabel, /not evidence/);
  assert.match(withExternal.markdown, /External map link \(not evidence\)/);

  const snapshot = h.repo.readSnapshot();
  const exports = snapshot.auditLog.filter((entry) => entry.eventType === 'INCIDENT_EXPORT_DRAFT_CREATED');
  assert.equal(exports.length, 2);
});

test('renderIncidentExport refuses unapproved, duplicate, and unredacted reports', () => {
  const base = {
    reportId: 'inc_1',
    problemType: 'illegal_parking',
    description: 'x',
    capturedAt: TEST_CAPTURED_AT,
    submittedAt: TEST_CAPTURED_AT,
    location: { ...TEST_CENTER, accuracyMeters: 5 },
    photos: [{ photoId: 'pho_1', redactedKey: 'redacted/aa/' + 'a'.repeat(64) + '.png', redactedSha256: 'a'.repeat(64), redactions: [] }],
    review: { status: 'approved' },
  };
  assert.equal(renderIncidentExport({ report: base }).ok, true);
  assert.equal(
    renderIncidentExport({ report: { ...base, review: { status: 'pending' } } }).code,
    'EXPORT_REQUIRES_APPROVAL',
  );
  assert.equal(
    renderIncidentExport({ report: { ...base, review: { status: 'approved', canonicalReportId: 'inc_0' } } }).code,
    'EXPORT_DUPLICATE_FORBIDDEN',
  );
  assert.equal(
    renderIncidentExport({ report: { ...base, photos: [{ photoId: 'pho_1', redactedKey: null }] } }).code,
    'EXPORT_REQUIRES_REDACTION',
  );
});

test('curator redaction endpoint persists and replaces regions, then approval needs no redaction payload', async (t) => {
  const h = harness(t);
  const incident = await submitTestIncident(h.service, h.actors.opA);
  const photoId = incident.photos[0].photoId;

  await assert.rejects(
    () =>
      h.service.redactIncidentPhoto(
        h.actors.opA,
        incident.reportId,
        { photoId, boxes: [] },
        newNonce(),
      ),
    isCode(403, 'FORBIDDEN'),
  );

  const own = await submitTestIncident(h.service, h.actors.curator1);
  await assert.rejects(
    () =>
      h.service.redactIncidentPhoto(
        h.actors.curator1,
        own.reportId,
        { photoId: own.photos[0].photoId, boxes: [] },
        newNonce(),
      ),
    isCode(403, 'SEPARATION_OF_DUTIES'),
  );

  await assert.rejects(
    () =>
      h.service.redactIncidentPhoto(
        h.actors.curator1,
        incident.reportId,
        { photoId, boxes: [{ x: 2, y: 0, width: 0.1, height: 0.1 }] },
        newNonce(),
      ),
    isCode(400, 'INVALID_REDACTION'),
  );
  await assert.rejects(
    () =>
      h.service.redactIncidentPhoto(
        h.actors.curator1,
        incident.reportId,
        { photoId: 'pho_missing', boxes: [] },
        newNonce(),
      ),
    isCode(404, 'NOT_FOUND'),
  );

  const first = await h.service.redactIncidentPhoto(
    h.actors.curator1,
    incident.reportId,
    { photoId, boxes: [{ x: 0.1, y: 0.1, width: 0.2, height: 0.2 }] },
    newNonce(),
  );
  assert.equal(first.photos[0].redacted, true);
  assert.ok(first.history.some((entry) => entry.event === 'REDACTION_RECORDED'));

  const replaced = await h.service.redactIncidentPhoto(
    h.actors.curator1,
    incident.reportId,
    { photoId, boxes: [] },
    newNonce(),
  );
  assert.equal(replaced.photos[0].redacted, true);
  const internal = await h.repo.getIncidentReportData({
    actor: h.actors.curator1,
    reportId: incident.reportId,
  });
  assert.deepEqual(internal.photos[0].redactions, []);

  const approved = await h.service.reviewIncident(
    h.actors.curator1,
    incident.reportId,
    { decision: 'approved' },
    newNonce(),
  );
  assert.equal(approved.review.status, 'approved');

  const auditEntries = h.repo
    .readSnapshot()
    .auditLog.filter((entry) => entry.eventType === 'INCIDENT_PHOTO_REDACTED');
  assert.equal(auditEntries.length, 2);
});

test('a failed submission transaction preserves the original error and leaves committed objects to grace-period reconciliation', async (t) => {
  const h = harness(t);
  const failingRepo = {
    ...h.repo,
    createIncidentReportTx: async ({ promoteEvidence }) => {
      // Simulate failure after promotion while holding the real local transaction lock.
      await h.repo.withEvidenceReconcileLock(async () => {
        await promoteEvidence();
      });
      throw Object.assign(new Error('database unavailable [TEST]'), {
        status: 503,
        code: 'DATABASE_UNAVAILABLE',
      });
    },
  };
  const service = createIncidentService({
    repo: failingRepo,
    storage: h.storage,
    now: () => TEST_NOW_MS,
  });

  await assert.rejects(
    () => submitTestIncident(service, h.actors.opA),
    isCode(503, 'DATABASE_UNAVAILABLE'),
  );
  // Promotion happens before the DB write, so no staged leftovers remain. The
  // unreferenced object is NOT deleted synchronously because a concurrent request
  // may share its content address; reconciliation removes it only after the grace.
  assert.deepEqual(await h.storage.list({ area: 'staging' }), []);
  const committed = await h.storage.list({ area: 'committed' });
  assert.equal(committed.length, 1);
  const key = committed[0].key;
  const emptyRepo = { async listIncidentEvidenceForReconciliation() { return []; } };

  const withinGrace = await reconcileEvidenceStorage({
    repository: emptyRepo,
    storage: h.storage,
    now: () => Date.now(),
    dryRun: false,
  });
  assert.equal(withinGrace.unreferencedRemoved, 0);
  assert.equal(await h.storage.exists(key), true);

  const afterGrace = await reconcileEvidenceStorage({
    repository: emptyRepo,
    storage: h.storage,
    now: () => Date.now() + 25 * 3_600_000,
    dryRun: false,
  });
  assert.equal(afterGrace.unreferencedRemoved, 1);
  assert.equal(await h.storage.exists(key), false);
});

test('commit-before-DB ordering and a crash after DB commit leave no dangling reference after restart', async (t) => {
  const h = harness(t);
  let objectExistedAtDbWrite = false;
  let committedReport = null;
  const crashingRepo = {
    ...h.repo,
    async createIncidentReportTx(args) {
      const key = args.report.photos[0].originalKey;
      const created = await h.repo.createIncidentReportTx({
        ...args,
        promoteEvidence: async () => {
          await args.promoteEvidence();
          objectExistedAtDbWrite = await h.storage.exists(key);
        },
      });
      committedReport = created;
      throw new Error('simulated process crash after DB commit [TEST]');
    },
  };
  const crashingService = createIncidentService({
    repo: crashingRepo,
    storage: h.storage,
    now: () => TEST_NOW_MS,
  });

  await assert.rejects(
    () => submitTestIncident(crashingService, h.actors.opA),
    /simulated process crash after DB commit/,
  );
  assert.equal(objectExistedAtDbWrite, true, 'object must be committed before the DB write');
  assert.ok(committedReport, 'DB commit happened before the simulated crash');
  const key = committedReport.photos[0].originalKey;
  assert.equal(
    await h.storage.exists(key),
    true,
    'a post-commit failure must not delete the referenced object',
  );

  const stored = await h.repo.getIncidentReportData({
    actor: h.actors.curator1,
    reportId: committedReport.reportId,
  });
  assert.equal(stored.photos[0].originalKey, key);

  // Simulated process restart: new storage adapter and service over the same durable state.
  const restartedStorage = createLocalEvidenceStorage({ rootDir: h.storageRoot });
  const restartedService = createIncidentService({
    repo: h.repo,
    storage: restartedStorage,
    now: () => TEST_NOW_MS,
  });
  const served = await restartedService.readPhoto(
    h.actors.opA,
    committedReport.reportId,
    committedReport.photos[0].photoId,
    'original',
  );
  assert.ok(served.bytes.length > 0);
  assert.equal(await restartedStorage.exists(key), true);
});

test('concurrent same-content submissions cannot delete the winner when the loser DB write fails', async (t) => {
  const h = harness(t);
  const png = await makeTestPng();
  let signalAAtDb;
  const aAtDb = new Promise((resolve) => { signalAAtDb = resolve; });
  let releaseA;
  const gateA = new Promise((resolve) => { releaseA = resolve; });
  const gatedRepo = {
    ...h.repo,
    async createIncidentReportTx(args) {
      if (args.actor.userId === h.actors.opA.userId) {
        await h.repo.withEvidenceReconcileLock(async () => {
          await args.promoteEvidence();
          signalAAtDb();
          await gateA;
        });
        throw Object.assign(new Error('database write failed for A [TEST]'), {
          status: 503,
          code: 'DATABASE_UNAVAILABLE',
        });
      }
      return h.repo.createIncidentReportTx(args);
    },
  };
  const service = createIncidentService({
    repo: gatedRepo,
    storage: h.storage,
    now: () => TEST_NOW_MS,
  });

  const aPromise = submitTestIncident(service, h.actors.opA, { png, nonce: newNonce('a') });
  const aOutcome = assert.rejects(aPromise, isCode(503, 'DATABASE_UNAVAILABLE'));
  await aAtDb; // A committed the key and is paused at its DB write

  const bPromise = submitTestIncident(service, h.actors.opB, { png, nonce: newNonce('b') });
  releaseA();
  const bResult = await bPromise;
  const bInternal = await h.repo.getIncidentReportData({
    actor: h.actors.curator1,
    reportId: bResult.reportId,
  });
  const key = bInternal.photos[0].originalKey;
  assert.equal(await h.storage.exists(key), true, 'winner references the shared key');

  await aOutcome;
  assert.equal(
    await h.storage.exists(key),
    true,
    'loser rollback must not delete the shared content address',
  );
  assert.ok((await h.storage.get(key)).length > 0);
  assert.deepEqual(await h.storage.list({ area: 'staging' }), []);

  const served = await service.readPhoto(
    h.actors.opB,
    bResult.reportId,
    bResult.photos[0].photoId,
    'original',
  );
  assert.ok(served.bytes.length > 0, 'winner DB reference must not dangle');
});

test('an oversized sanitized derivative is rejected with 413 before storage or DB write', async (t) => {
  const h = harness(t);
  let dbCalls = 0;
  const countingRepo = {
    ...h.repo,
    createIncidentReportTx: async () => {
      dbCalls += 1;
      throw new Error('must not be called');
    },
  };
  const service = createIncidentService({
    repo: countingRepo,
    storage: h.storage,
    now: () => TEST_NOW_MS,
    imageProcessor: {
      inspectAndSanitizePhoto: async () => ({
        ok: true,
        value: {
          sanitized: Buffer.from('sanitized'),
          format: 'png',
          ext: 'png',
          sha256: 'a'.repeat(64),
          width: 96,
          height: 96,
          bytes: MAX_PHOTO_BYTES + 1,
        },
      }),
      renderRedactedDerivative: async () => ({ ok: false }),
    },
  });

  await assert.rejects(
    () => submitTestIncident(service, h.actors.opA),
    isCode(413, 'PHOTO_TOO_LARGE'),
  );
  assert.equal(dbCalls, 0);
  assert.deepEqual(await h.storage.list({ area: 'staging' }), []);
  assert.deepEqual(await h.storage.list({ area: 'committed' }), []);
});

test('draft export payload contains no original keys, hashes, or bytes', async (t) => {
  const h = harness(t);
  const incident = await submitTestIncident(h.service, h.actors.opA);
  await approve(h, incident.reportId);
  const internal = await h.repo.getIncidentReportData({
    actor: h.actors.curator1,
    reportId: incident.reportId,
  });
  const photo = internal.photos[0];
  const originalBytes = await h.storage.get(photo.originalKey);
  const draft = await h.service.exportDraft(h.actors.curator1, incident.reportId, {
    nonce: newNonce('export'),
  });

  const jsonText = JSON.stringify(draft.json);
  for (const needle of [photo.originalKey, photo.sha256, originalBytes.toString('base64')]) {
    assert.equal(draft.markdown.includes(needle), false, 'markdown leaked original material');
    assert.equal(jsonText.includes(needle), false, 'json leaked original material');
  }
  assert.equal(jsonText.includes(photo.redactedSha256), true, 'redacted reference is expected');
  assert.equal(draft.json.redactedEvidence.length, 1);
});

// ---------------------------------------------------------------------------
// Empty production behaviour
// ---------------------------------------------------------------------------

test('with no incident data the API surface stays blank rather than inventing incidents', async (t) => {
  const h = harness(t);
  assert.deepEqual(await h.service.listIncidents(h.actors.opA), []);
  assert.deepEqual(await h.service.listReviewQueue(h.actors.curator1), []);
  assert.deepEqual(await h.service.listClusters(h.actors.curator1), []);
  await assert.rejects(
    () => h.service.getIncident(h.actors.opA, 'inc_missing'),
    isCode(404, 'NOT_FOUND'),
  );
});

// ---------------------------------------------------------------------------
// Mocked PostgreSQL parity and migration kernel
// ---------------------------------------------------------------------------

function createMockPgPool({ reportRow, photoRow, historyRow, redactionRow = null }) {
  const queries = [];
  const pool = {
    async connect() {
      return {
        async query(sql, params = []) {
          queries.push({ sql, params });
          if (sql.includes('FROM pg_roles')) {
            return {
              rows: [{ is_super: false, has_bypassrls: false, inherits_roles: false, owns_tables: false }],
              rowCount: 1,
            };
          }
          if (sql.includes('INSERT INTO request_nonces')) {
            return { rows: [{ nonce: params[1] }], rowCount: 1 };
          }
          if (sql.includes('FROM incident_reports WHERE report_id')) {
            return { rows: reportRow ? [reportRow] : [], rowCount: reportRow ? 1 : 0 };
          }
          if (sql.includes('FROM incident_photos WHERE report_id')) {
            return { rows: photoRow ? [photoRow] : [], rowCount: photoRow ? 1 : 0 };
          }
          if (sql.includes('FROM incident_redactions')) {
            return { rows: redactionRow ? [redactionRow] : [], rowCount: redactionRow ? 1 : 0 };
          }
          if (sql.includes('FROM incident_history')) {
            return { rows: historyRow ? [historyRow] : [], rowCount: historyRow ? 1 : 0 };
          }
          return { rows: [], rowCount: 0 };
        },
        release() {},
      };
    },
  };
  return { pool, queries };
}

test('postgres repository maps private incident rows and rejects self-review in the kernel', async () => {
  const reportRow = {
    report_id: 'inc_pg_1',
    problem_type: 'illegal_parking',
    reporter_id: 'usr_op_a',
    reporter_org_id: 'org_a',
    facility_id: null,
    latitude: 21.1456,
    longitude: 79.0816,
    accuracy_meters: 9,
    description: 'Synthetic PG fixture',
    captured_at: new Date(TEST_NOW_MS),
    submitted_at: new Date(TEST_NOW_MS),
    geohash7: 'te7u4',
    review_status: 'pending',
    reviewer_id: null,
    reviewed_at: null,
    review_reason: null,
    canonical_report_id: null,
    created_at: new Date(TEST_NOW_MS),
    updated_at: new Date(TEST_NOW_MS),
  };
  const photoRow = {
    photo_id: 'pho_pg_1',
    report_id: 'inc_pg_1',
    sha256: 'a'.repeat(64),
    original_key: `originals/aa/${'a'.repeat(64)}.png`,
    stored_bytes: 1234,
    width: 96,
    height: 96,
    redacted_key: null,
    redacted_sha256: null,
    redacted_at: null,
    redacted_by: null,
  };
  const historyRow = {
    occurred_at: new Date(TEST_NOW_MS),
    event_type: 'SUBMITTED',
    actor_id: 'usr_op_a',
    actor_role: 'operator',
    detail: { photoCount: 1 },
  };

  const { pool, queries } = createMockPgPool({ reportRow, photoRow, historyRow });
  const repo = createPostgresRepository({ pool });
  const actor = { userId: 'usr_cur_1', orgId: 'org_cur', role: 'curator' };
  const report = await repo.getIncidentReportData({ actor, reportId: 'inc_pg_1' });
  assert.equal(report.reportId, 'inc_pg_1');
  assert.equal(report.photos[0].photoId, 'pho_pg_1');
  assert.equal(report.history[0].event, 'SUBMITTED');
  assert.ok(queries.some((q) => q.sql === 'SET LOCAL ROLE parkenexeus_curator_rw'));

  const selfReportRow = { ...reportRow, reporter_id: 'usr_cur_1' };
  const selfMock = createMockPgPool({ reportRow: selfReportRow, photoRow, historyRow });
  const selfRepo = createPostgresRepository({ pool: selfMock.pool });
  await assert.rejects(
    () =>
      selfRepo.reviewIncidentTx({
        actor,
        nonce: 'nonce-pg-review',
        nowMs: TEST_NOW_MS,
        nowIso: new Date(TEST_NOW_MS).toISOString(),
        reportId: 'inc_pg_1',
        decision: 'rejected',
        reason: 'self',
        freshnessWindowMinutes: 90,
      }),
    isCode(403, 'SEPARATION_OF_DUTIES'),
  );
  assert.ok(selfMock.queries.some((q) => q.sql === 'ROLLBACK'));
});

test('postgres review fails closed when the photo UPDATE affects no row (no partial regions)', async () => {
  const reportRow = {
    report_id: 'inc_pg_1',
    problem_type: 'illegal_parking',
    reporter_id: 'usr_op_a',
    reporter_org_id: 'org_a',
    facility_id: null,
    latitude: 21.1456,
    longitude: 79.0816,
    accuracy_meters: 9,
    description: 'Synthetic PG fixture',
    captured_at: new Date(TEST_NOW_MS),
    submitted_at: new Date(TEST_NOW_MS),
    geohash7: 'te7u4m8',
    review_status: 'pending',
    reviewer_id: null,
    reviewed_at: null,
    review_reason: null,
    canonical_report_id: null,
    created_at: new Date(TEST_NOW_MS),
    updated_at: new Date(TEST_NOW_MS),
  };
  const { pool, queries } = createMockPgPool({ reportRow, photoRow: null, historyRow: null });
  const repo = createPostgresRepository({ pool });
  const actor = { userId: 'usr_cur_1', orgId: 'org_cur', role: 'curator' };
  const nowIso = new Date(TEST_NOW_MS).toISOString();

  await assert.rejects(
    () =>
      repo.reviewIncidentTx({
        actor,
        nonce: 'nonce-pg-photo',
        nowMs: TEST_NOW_MS,
        nowIso,
        reportId: 'inc_pg_1',
        decision: 'approved',
        reason: null,
        redactions: [
          {
            photoId: 'pho_pg_1',
            redactedKey: `redacted/aa/${'b'.repeat(64)}.png`,
            redactedSha256: 'b'.repeat(64),
            redactedAt: nowIso,
            redactedBy: 'usr_cur_1',
            boxes: [{ x: 0.1, y: 0.1, width: 0.2, height: 0.2 }],
          },
        ],
        freshnessWindowMinutes: 90,
      }),
    isCode(400, 'REDACTION_TARGET_MISMATCH'),
  );
  assert.equal(
    queries.some((query) => query.sql.includes('INSERT INTO incident_redactions')),
    false,
  );
  assert.ok(queries.some((query) => query.sql === 'ROLLBACK'));
});

test('migration 002 preserves the admin-owner/runtime RLS kernel and append-only history', () => {
  const ddl = readFileSync(resolve(process.cwd(), 'backend/migrations/002_incidents.sql'), 'utf8');
  for (const required of [
    'FORCE ROW LEVEL SECURITY',
    "current_user = 'parkenexeus_curator_rw'",
    "current_user = 'parkenexeus_operator_rw'",
    'reviewer_id <> reporter_id',
    'trg_incident_history_immutable',
    'prevent_incident_history_mutation()',
    'redacted_key ~',
    "review_status IN ('pending', 'approved', 'rejected', 'duplicate')",
  ]) {
    assert.ok(ddl.includes(required), `missing 002 clause: ${required}`);
  }
  assert.equal(/\bTRUNCATE\b/i.test(ddl), false);
  assert.equal(/\bDROP\s+DATABASE\b/i.test(ddl), false);
  assert.equal(/GRANT\s+CREATE\b/i.test(ddl), false);
  assert.equal(/GRANT\s+ALL\b/i.test(ddl), false);
  assert.equal(/GRANT\s+DELETE\b/i.test(ddl), false);
  assert.equal(/GRANT\s+UPDATE\s+ON\s+incident_reports/i.test(ddl), false);
  assert.ok(ddl.includes('GRANT UPDATE (review_status, reviewer_id, reviewed_at, review_reason, canonical_report_id, updated_at)'));

  const ddl003 = readFileSync(
    resolve(process.cwd(), 'backend/migrations/003_incident_redaction_replace.sql'),
    'utf8',
  );
  assert.match(ddl003, /GRANT DELETE ON incident_redactions TO parkenexeus_curator_rw/);
  assert.equal(/GRANT\s+(ALL|CREATE|TRUNCATE)/i.test(ddl003), false);

  // Pending-only redaction writes are enforced at the RLS layer, not only in app code.
  const policyBlock = (name) => {
    const start = ddl.indexOf(`CREATE POLICY ${name} `);
    assert.ok(start >= 0, `missing policy ${name}`);
    return ddl.slice(start, ddl.indexOf(';', start));
  };
  assert.match(policyBlock('incident_photos_update_curator'), /review_status = 'pending'/);
  for (const name of [
    'incident_redactions_insert_pending',
    'incident_redactions_update_pending',
    'incident_redactions_delete_pending',
  ]) {
    assert.match(policyBlock(name), /review_status = 'pending'/, name);
  }
  assert.equal(
    policyBlock('incident_redactions_select_curator').includes("review_status = 'pending'"),
    false,
    'redaction reads must remain available after review for export/detail',
  );
  assert.equal(ddl.includes('CREATE POLICY incident_redactions_curator '), false);

  // Redaction boxes are bounded normalized coordinates at the storage boundary too.
  assert.deepEqual(normalizeRedactionBoxes([]), []);
  assert.equal(normalizeRedactionBoxes([{ x: 0, y: 0, width: 1, height: 1 }]).length, 1);
  assert.equal(normalizeRedactionBoxes([{ x: 0.5, y: 0, width: 0.6, height: 0.1 }]), null);
  assert.equal(normalizeRedactionBoxes([{ x: -0.1, y: 0, width: 0.1, height: 0.1 }]), null);
  assert.equal(normalizeRedactionBoxes('nope'), null);
});
