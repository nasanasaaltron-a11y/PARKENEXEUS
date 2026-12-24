// Incident evidence workflow service: authorized submissions with private photo
// storage, reviewer redaction/approval/deduplication, reviewed-only clustering,
// and curator draft exports. Never contacts police, never alleges automatically.

import { randomUUID } from 'node:crypto';

import { isNonEmptyString, isPlainObject } from './ingest.js';
import {
  DEFAULT_CLUSTER_MIN_REPORTS,
  DEFAULT_FRESHNESS_WINDOW_MINUTES,
  buildIncidentClusters,
  encodeGeohash,
  freshnessLabelFor,
  normalizeRedactionBoxes,
  renderIncidentExport,
  resolveClusterMinReports,
  resolveFreshnessWindowMinutes,
  validateIncidentSubmission,
} from './incidents.js';
import {
  MAX_PHOTO_BYTES,
  inspectAndSanitizePhoto,
  renderRedactedDerivative,
} from './incident-images.js';

function httpError(status, code, message) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

function decodeBase64Photo(data) {
  if (typeof data !== 'string') return null;
  const clean = data.replace(/\s/g, '');
  if (clean.length === 0 || clean.length % 4 !== 0) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(clean)) return null;
  const buffer = Buffer.from(clean, 'base64');
  if (buffer.length === 0 || buffer.toString('base64') !== clean) return null;
  return buffer;
}

function boundedReason(raw, { required }) {
  if (raw === undefined || raw === null || raw === '') {
    if (required) return { ok: false };
    return { ok: true, value: null };
  }
  if (!isNonEmptyString(raw)) return { ok: false };
  const value = raw.trim();
  if (value.length > 1000) return { ok: false };
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value)) return { ok: false };
  return { ok: true, value };
}

/** API-safe report projection: no reporter/reviewer identity, no private storage keys. */
export function toIncidentReportView(report, { nowMs = Date.now(), windowMinutes } = {}) {
  const freshness = freshnessLabelFor({
    capturedAt: report.capturedAt,
    nowMs,
    windowMinutes,
  });
  return {
    reportId: report.reportId,
    problemType: report.problemType,
    facilityId: report.facilityId ?? null,
    location: {
      lat: report.location.lat,
      lon: report.location.lon,
      accuracyMeters: report.location.accuracyMeters,
    },
    description: report.description,
    capturedAt: report.capturedAt,
    submittedAt: report.submittedAt,
    freshness: { state: freshness.state, label: freshness.label },
    review: {
      status: report.review.status,
      reviewedAt: report.review.reviewedAt ?? null,
      reason: report.review.reason ?? null,
      canonicalReportId: report.review.canonicalReportId ?? null,
    },
    photos: (report.photos ?? []).map((photo) => ({
      photoId: photo.photoId,
      width: photo.width,
      height: photo.height,
      bytes: photo.bytes,
      redacted: Boolean(photo.redactedKey),
      redactions: Array.isArray(photo.redactions) ? photo.redactions.map((box) => ({ ...box })) : [],
    })),
    history: (report.history ?? []).map((entry) => ({
      at: entry.at,
      event: entry.event,
      actorRole: entry.actorRole,
      detail: entry.detail ?? {},
    })),
    createdAt: report.createdAt,
    updatedAt: report.updatedAt,
  };
}

export function createIncidentService({
  repo,
  storage,
  now = () => Date.now(),
  freshnessWindowMinutes = DEFAULT_FRESHNESS_WINDOW_MINUTES,
  clusterMinReports = DEFAULT_CLUSTER_MIN_REPORTS,
  imageProcessor = { inspectAndSanitizePhoto, renderRedactedDerivative },
} = {}) {
  const windowMinutes = resolveFreshnessWindowMinutes(freshnessWindowMinutes);
  const minClusterReports = resolveClusterMinReports(clusterMinReports);

  function requireRepo() {
    if (!repo) {
      throw httpError(503, 'PRODUCTION_DB_NOT_CONFIGURED', 'Incident repository is not configured');
    }
    return repo;
  }

  function requireStorage() {
    if (!storage) {
      throw httpError(503, 'PRIVATE_STORAGE_UNAVAILABLE', 'Private evidence storage is not configured');
    }
    return storage;
  }

  function requireCurator(actor) {
    if (actor?.role !== 'curator') {
      throw httpError(403, 'FORBIDDEN', 'Curator role is required');
    }
  }

  async function submitIncident(actor, payload, nonce) {
    const repository = requireRepo();
    const privateStorage = requireStorage();
    const nowMs = now();
    const nowIso = new Date(nowMs).toISOString();

    const validated = validateIncidentSubmission(payload, { nowMs });
    if (!validated.ok) throw httpError(400, validated.code, validated.message);
    const submission = validated.value;

    const stagedObjects = [];
    try {
      const photos = [];
      const seenHashes = new Set();
      for (const rawPhoto of submission.photos) {
        const bytes = decodeBase64Photo(rawPhoto.dataBase64);
        if (!bytes) throw httpError(400, 'INVALID_PHOTOS', 'Photo data must be canonical base64');
        if (bytes.length > MAX_PHOTO_BYTES) {
          throw httpError(413, 'PHOTO_TOO_LARGE', 'Photo exceeds the 10 MB limit');
        }
        const inspected = await imageProcessor.inspectAndSanitizePhoto(bytes);
        if (!inspected.ok) {
          throw httpError(
            inspected.code === 'PHOTO_TOO_LARGE' ? 413 : 400,
            inspected.code,
            inspected.message,
          );
        }
        const image = inspected.value;
        // Re-check the sanitized output: the DB CHECK must never be the first line of defense.
        if (!Number.isInteger(image.bytes) || image.bytes > MAX_PHOTO_BYTES) {
          throw httpError(413, 'PHOTO_TOO_LARGE', 'Sanitized photo exceeds the 10 MB limit');
        }
        if (seenHashes.has(image.sha256)) {
          throw httpError(400, 'DUPLICATE_PHOTO', 'Duplicate photo content in one report');
        }
        seenHashes.add(image.sha256);
        const staged = await privateStorage.put({
          kind: 'originals',
          sha256: image.sha256,
          ext: image.ext,
          data: image.sanitized,
        });
        // Stage now; promote only from inside the repository transaction lock.
        stagedObjects.push({ ...staged });
        const originalKey = staged.key;
        photos.push({
          photoId: `pho_${randomUUID().slice(0, 12)}`,
          sha256: image.sha256,
          format: image.format,
          ext: image.ext,
          originalKey,
          bytes: image.bytes,
          width: image.width,
          height: image.height,
          redactedKey: null,
          redactedSha256: null,
          redactedAt: null,
          redactedBy: null,
        });
      }

      const report = {
        reportId: `inc_${randomUUID()}`,
        problemType: submission.problemType,
        reporterId: actor.userId,
        reporterOrgId: actor.orgId,
        facilityId: submission.facilityId,
        location: submission.location,
        description: submission.description,
        capturedAt: submission.capturedAt,
        submittedAt: nowIso,
        geohash7: encodeGeohash(submission.location.lat, submission.location.lon, 7),
        photos,
        review: {
          status: 'pending',
          reviewerId: null,
          reviewedAt: null,
          reason: null,
          canonicalReportId: null,
        },
        history: [
          {
            at: nowIso,
            event: 'SUBMITTED',
            actorId: actor.userId,
            actorRole: actor.role,
            detail: { problemType: submission.problemType, photoCount: photos.length },
          },
        ],
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      const created = await repository.createIncidentReportTx({
        actor,
        nonce,
        nowMs,
        nowIso,
        report,
        promoteEvidence: async () => {
          for (const staged of stagedObjects) await privateStorage.commit(staged);
        },
      });
      for (const staged of stagedObjects) {
        if (typeof privateStorage.clearPendingReference === 'function') {
          try {
            await privateStorage.clearPendingReference(staged);
          } catch {
            // Best effort: reconciliation honors durable DB references regardless.
          }
        }
      }
      return toIncidentReportView(created, { nowMs, windowMinutes });
    } catch (err) {
      // Never delete committed objects here: a concurrent request may have deduped to
      // the same content address and referenced it in the database. Unreferenced
      // committed objects are removed only by reconciliation after the grace period.
      if (typeof privateStorage.clearPendingReference === 'function') {
        for (const staged of stagedObjects) {
          try {
            await privateStorage.clearPendingReference(staged);
          } catch {
            // Best effort; a stale pending marker expires with the staging TTL.
          }
        }
      }
      throw err;
    }
  }

  async function listIncidents(actor, { status = null } = {}) {
    const repository = requireRepo();
    const reports = await repository.listIncidentReportData({ actor, status });
    const nowMs = now();
    return reports.map((report) => toIncidentReportView(report, { nowMs, windowMinutes }));
  }

  async function getIncident(actor, reportId) {
    const repository = requireRepo();
    if (!isNonEmptyString(reportId)) throw httpError(400, 'INVALID_REQUEST', 'reportId is required');
    const report = await repository.getIncidentReportData({ actor, reportId: reportId.trim() });
    if (!report) throw httpError(404, 'NOT_FOUND', 'Incident report not found');
    return toIncidentReportView(report, { nowMs: now(), windowMinutes });
  }

  async function listReviewQueue(actor) {
    requireCurator(actor);
    const repository = requireRepo();
    const reports = await repository.listIncidentReportData({ actor, status: 'pending' });
    const nowMs = now();
    return reports.map((report) => toIncidentReportView(report, { nowMs, windowMinutes }));
  }

  async function readPhoto(actor, reportId, photoId, variant = 'original') {
    const repository = requireRepo();
    const privateStorage = requireStorage();
    if (variant !== 'original' && variant !== 'redacted') {
      throw httpError(400, 'INVALID_REQUEST', 'variant must be original or redacted');
    }
    const report = await repository.getIncidentReportData({
      actor,
      reportId: String(reportId ?? '').trim(),
    });
    if (!report) throw httpError(404, 'NOT_FOUND', 'Incident report not found');
    const photo = (report.photos ?? []).find((item) => item.photoId === photoId);
    if (!photo) throw httpError(404, 'NOT_FOUND', 'Photo not found');
    const key = variant === 'redacted' ? photo.redactedKey : photo.originalKey;
    if (!key) throw httpError(404, 'NOT_FOUND', 'Requested photo variant is not available');
    const bytes = await privateStorage.get(key);
    return {
      bytes,
      contentType: key.endsWith('.png') ? 'image/png' : 'image/jpeg',
    };
  }

  async function redactIncidentPhoto(actor, reportId, payload, nonce) {
    requireCurator(actor);
    const repository = requireRepo();
    const privateStorage = requireStorage();
    if (!isPlainObject(payload) || !isNonEmptyString(payload.photoId)) {
      throw httpError(400, 'INVALID_REDACTION', 'photoId is required');
    }
    const boxes = normalizeRedactionBoxes(payload.boxes);
    if (boxes === null) {
      throw httpError(400, 'INVALID_REDACTION', 'Boxes must be normalized 0..1 rectangles');
    }
    const report = await repository.getIncidentReportData({
      actor,
      reportId: String(reportId ?? '').trim(),
    });
    if (!report) throw httpError(404, 'NOT_FOUND', 'Incident report not found');
    if (report.reporterId === actor.userId) {
      throw httpError(
        403,
        'SEPARATION_OF_DUTIES',
        'Reviewer must be a different person from the reporter',
      );
    }
    if (report.review.status !== 'pending') {
      throw httpError(409, 'ALREADY_REVIEWED', 'Incident report has already been reviewed');
    }
    const photo = report.photos.find((item) => item.photoId === payload.photoId);
    if (!photo) throw httpError(404, 'NOT_FOUND', 'Photo not found');

    const source = await privateStorage.get(photo.originalKey);
    const rendered = await imageProcessor.renderRedactedDerivative({ sourceBuffer: source, boxes });
    if (!rendered.ok) throw httpError(400, rendered.code, rendered.message);
    const staged = await privateStorage.put({
      kind: 'redacted',
      sha256: rendered.value.sha256,
      ext: rendered.value.ext,
      data: rendered.value.buffer,
    });

    const nowMs = now();
    const nowIso = new Date(nowMs).toISOString();
    try {
      const updated = await repository.persistIncidentRedactionTx({
        actor,
        nonce,
        nowMs,
        nowIso,
        reportId: report.reportId,
        photoId: photo.photoId,
        redactedKey: staged.key,
        redactedSha256: rendered.value.sha256,
        redactedAt: nowIso,
        redactedBy: actor.userId,
        boxes,
        promoteEvidence: () => privateStorage.commit(staged),
      });
      if (typeof privateStorage.clearPendingReference === 'function') {
        try { await privateStorage.clearPendingReference(staged); } catch { /* best effort */ }
      }
      return toIncidentReportView(updated, { nowMs, windowMinutes });
    } catch (err) {
      // Do not delete committed object: may be content-address-deduped/referenced.
      // Reconciliation removes unreferenced committed objects after grace period.
      if (typeof privateStorage.clearPendingReference === 'function') {
        try { await privateStorage.clearPendingReference(staged); } catch { /* best effort */ }
      }
      throw err;
    }
  }

  async function reviewIncident(actor, reportId, payload, nonce) {
    requireCurator(actor);
    const repository = requireRepo();
    if (!isPlainObject(payload)) throw httpError(400, 'INVALID_REQUEST', 'Payload must be an object');
    if (!isNonEmptyString(reportId)) throw httpError(400, 'INVALID_REQUEST', 'reportId is required');

    const decision = payload.decision;
    if (decision !== 'approved' && decision !== 'rejected') {
      throw httpError(400, 'INVALID_DECISION', 'decision must be approved or rejected');
    }
    const reason = boundedReason(payload.reason, { required: decision === 'rejected' });
    if (!reason.ok) {
      throw httpError(400, 'INVALID_REASON', 'A bounded plain-text reason is required for rejection');
    }

    const report = await repository.getIncidentReportData({ actor, reportId: reportId.trim() });
    if (!report) throw httpError(404, 'NOT_FOUND', 'Incident report not found');
    if (report.reporterId === actor.userId) {
      throw httpError(
        403,
        'SEPARATION_OF_DUTIES',
        'Reviewer must be a different person from the reporter',
      );
    }
    if (report.review.status !== 'pending') {
      throw httpError(409, 'ALREADY_REVIEWED', 'Incident report has already been reviewed');
    }

    const nowMs = now();
    const nowIso = new Date(nowMs).toISOString();
    const redactions = [];
    const stagedRedactions = [];
    let redactionStorage = null;

    try {
      if (decision === 'approved') {
        const entries = Array.isArray(payload.redactions) ? payload.redactions : null;
        const alreadyRedacted = report.photos.every((photo) => isNonEmptyString(photo.redactedKey));
        if (!entries && !alreadyRedacted) {
          throw httpError(
            400,
            'REDACTION_REQUIRED',
            'Every photo needs an explicit redaction decision before approval',
          );
        }
        const byPhoto = new Map();
        for (const entry of entries ?? []) {
          if (!isPlainObject(entry) || !isNonEmptyString(entry.photoId)) {
            throw httpError(400, 'INVALID_REDACTION', 'Each redaction entry needs a photoId');
          }
          if (byPhoto.has(entry.photoId)) {
            throw httpError(400, 'INVALID_REDACTION', 'Duplicate redaction entry for a photo');
          }
          const boxes = normalizeRedactionBoxes(entry.boxes);
          if (boxes === null) {
            throw httpError(400, 'INVALID_REDACTION', 'Boxes must be normalized 0..1 rectangles');
          }
          byPhoto.set(entry.photoId, boxes);
        }

        if (byPhoto.size > 0) {
          redactionStorage = requireStorage();
          for (const photo of report.photos) {
            if (!byPhoto.has(photo.photoId)) {
              if (isNonEmptyString(photo.redactedKey)) continue;
              throw httpError(
                400,
                'REDACTION_REQUIRED',
                'Every photo needs an explicit redaction decision before approval',
              );
            }
            const boxes = byPhoto.get(photo.photoId);
            const source = await redactionStorage.get(photo.originalKey);
            const rendered = await imageProcessor.renderRedactedDerivative({
              sourceBuffer: source,
              boxes,
            });
            if (!rendered.ok) {
              throw httpError(400, rendered.code, rendered.message);
            }
            const staged = await redactionStorage.put({
              kind: 'redacted',
              sha256: rendered.value.sha256,
              ext: rendered.value.ext,
              data: rendered.value.buffer,
            });
            // Promotion is deferred until the repository owns the shared lock.
            stagedRedactions.push({ ...staged });
            redactions.push({
              photoId: photo.photoId,
              redactedKey: staged.key,
              redactedSha256: rendered.value.sha256,
              redactedAt: nowIso,
              redactedBy: actor.userId,
              boxes,
            });
          }
        }
      }

      const reviewed = await repository.reviewIncidentTx({
        actor,
        nonce,
        nowMs,
        nowIso,
        reportId: reportId.trim(),
        decision,
        reason: reason.value,
        redactions,
        freshnessWindowMinutes: windowMinutes,
        promoteEvidence: async () => {
          for (const staged of stagedRedactions) await redactionStorage.commit(staged);
        },
      });
      for (const staged of stagedRedactions) {
        if (typeof redactionStorage?.clearPendingReference === 'function') {
          try { await redactionStorage.clearPendingReference(staged); } catch { /* best effort */ }
        }
      }
      return toIncidentReportView(reviewed, { nowMs, windowMinutes });
    } catch (err) {
      // Do NOT delete committed redaction objects on rollback: concurrent dedupe or
      // a later retry may reference the same content address. Reconciliation cleans
      // unreferenced committed objects only after grace period.
      if (typeof redactionStorage?.clearPendingReference === 'function') {
        for (const staged of stagedRedactions) {
          try { await redactionStorage.clearPendingReference(staged); } catch { /* best effort */ }
        }
      }
      throw err;
    }
  }

  async function listClusters(actor, { minReports } = {}) {
    requireCurator(actor);
    const repository = requireRepo();
    const rows = await repository.listApprovedIncidentsForClustering();
    return buildIncidentClusters(rows, {
      minReports: minReports ?? minClusterReports,
      nowMs: now(),
      windowMinutes,
    });
  }

  async function exportDraft(actor, reportId, { includeExternalMapLink = false, nonce = null } = {}) {
    requireCurator(actor);
    const repository = requireRepo();
    const report = await repository.getIncidentReportData({
      actor,
      reportId: String(reportId ?? '').trim(),
    });
    if (!report) throw httpError(404, 'NOT_FOUND', 'Incident report not found');

    const nowMs = now();
    const freshness = freshnessLabelFor({
      capturedAt: report.capturedAt,
      nowMs,
      windowMinutes,
    });
    const rendered = renderIncidentExport({
      report: { ...report, freshness },
      includeExternalMapLink: includeExternalMapLink === true,
    });
    if (!rendered.ok) {
      throw httpError(409, rendered.code, rendered.message);
    }

    const exportId = `exp_${randomUUID().slice(0, 12)}`;
    const nowIso = new Date(nowMs).toISOString();
    await repository.recordIncidentExportTx({
      actor,
      nonce,
      reportId: report.reportId,
      exportId,
      nowMs,
      nowIso,
    });
    return { exportId, markdown: rendered.value.markdown, json: rendered.value.json };
  }

  return {
    freshnessWindowMinutes: windowMinutes,
    clusterMinReports: minClusterReports,
    submitIncident,
    listIncidents,
    getIncident,
    listReviewQueue,
    readPhoto,
    redactIncidentPhoto,
    reviewIncident,
    listClusters,
    exportDraft,
  };
}
