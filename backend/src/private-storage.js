// Evidence storage adapter contract.
//
//   { driver, configured, localOnly, put, commit, markPendingReference,
//     clearPendingReference, get, exists, remove, list }
//
//   put({ kind: 'originals'|'redacted', sha256, ext, data }) -> { key, stagingId }
//       Writes durable staging data plus a promotion manifest; `key` is the
//       deterministic content address. Nothing is readable until commit().
//   commit({ key, stagingId }) -> { key, committed, deduplicated, recovered? }
//       Promotes a staged object before the database references it. Idempotent and
//       crash-recoverable: a retry after rename-before-manifest-cleanup recovers.
//   markPendingReference / clearPendingReference
//       Short-lived marker protecting a committed key while a DB transaction that
//       will reference it is in flight. Stale markers expire with the staging TTL.
//   get(key) -> Buffer            reads a committed object
//   exists(key) -> boolean        checks a committed object
//   remove(keyOrHandle) -> boolean  removes a committed key or a staged object
//   list({ area: 'staging'|'originals'|'redacted'|'committed' })
//       -> [{ area, id, key, bytes, modifiedAtMs, ... }]  (used by reconciliation)
//
// Drivers: `local` filesystem (explicit local-only dev/test driver) and
// `unconfigured` (fail closed). Hosted production requires a genuinely shared
// private durable driver; none is implemented here, so production/hosted fails
// closed unless PARKENEXEUS_EVIDENCE_STORAGE_LOCAL_ONLY=true explicitly
// acknowledges single-instance local-only mode. The service never touches paths.

import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, resolve, sep } from 'node:path';

export const EVIDENCE_STORAGE_NOT_CONFIGURED = 'EVIDENCE_STORAGE_NOT_CONFIGURED';
export const SUPPORTED_EVIDENCE_STORAGE_DRIVERS = Object.freeze(['local']);
export const COMMITTED_EVIDENCE_KEY_RE =
  /^(originals|redacted)\/[a-f0-9]{2}\/[a-f0-9]{64}\.(jpg|png)$/;
export const STAGING_ID_RE = /^[a-f0-9]{32}$/;

const SHA256_HEX_RE = /^[a-f0-9]{64}$/;

export function evidenceStorageError(code, message, status = 503) {
  const err = new Error(message);
  err.code = code;
  err.status = status;
  return err;
}

/**
 * Resolve driver/root without falling back to local disk in production.
 * Env names only (no secrets): PARKENEXEUS_EVIDENCE_STORAGE_DRIVER,
 * PARKENEXEUS_EVIDENCE_STORAGE_ROOT, PARKENEXEUS_EVIDENCE_STORAGE_LOCAL_ONLY.
 */
export function resolveEvidenceStorageConfig({ env = process.env, rootDir = null } = {}) {
  const driverRaw =
    typeof env?.PARKENEXEUS_EVIDENCE_STORAGE_DRIVER === 'string'
      ? env.PARKENEXEUS_EVIDENCE_STORAGE_DRIVER.trim().toLowerCase()
      : '';
  const rootRaw =
    typeof rootDir === 'string' && rootDir.trim().length > 0
      ? rootDir.trim()
      : typeof env?.PARKENEXEUS_EVIDENCE_STORAGE_ROOT === 'string'
        ? env.PARKENEXEUS_EVIDENCE_STORAGE_ROOT.trim()
        : '';
  const isProduction = env?.NODE_ENV === 'production';

  if (driverRaw && !SUPPORTED_EVIDENCE_STORAGE_DRIVERS.includes(driverRaw)) {
    return {
      configured: false,
      driver: driverRaw,
      rootDir: null,
      reason: `Unsupported evidence storage driver "${driverRaw}" (allowed: ${SUPPORTED_EVIDENCE_STORAGE_DRIVERS.join(', ')})`,
    };
  }
  if (isProduction && (!driverRaw || !rootRaw)) {
    return {
      configured: false,
      driver: driverRaw || null,
      rootDir: null,
      reason: 'Evidence storage driver/root is not configured in production',
    };
  }
  // Hosted production must not use process-local disk. Only an explicit local-only
  // single-instance mode is allowed for local/dev verification; no shared durable
  // hosted driver is implemented in this repo.
  const localOnlyAck = env?.PARKENEXEUS_EVIDENCE_STORAGE_LOCAL_ONLY === 'true';
  if (isProduction && (driverRaw || 'local') === 'local' && !localOnlyAck) {
    return {
      configured: false,
      driver: 'local',
      rootDir: null,
      reason:
        'Hosted evidence storage unavailable: local disk is not a shared durable driver. Set PARKENEXEUS_EVIDENCE_STORAGE_LOCAL_ONLY=true only for explicit single-instance local-only mode.',
    };
  }
  if ((driverRaw || 'local') === 'local' && env?.PARKENEXEUS_DEPLOYMENT_TARGET === 'hosted') {
    return {
      configured: false,
      driver: 'local',
      rootDir: null,
      reason: 'Hosted deployment requires a shared private durable evidence driver; local-only mode is not allowed.',
    };
  }
  return {
    configured: true,
    driver: driverRaw || 'local',
    rootDir: rootRaw ? resolve(rootRaw) : resolve(process.cwd(), 'backend', 'data', 'private'),
    localOnly: (driverRaw || 'local') === 'local',
    reason: null,
  };
}

export function createUnconfiguredEvidenceStorage(reason = 'not configured') {
  const fail = async () => {
    throw evidenceStorageError(
      EVIDENCE_STORAGE_NOT_CONFIGURED,
      `Evidence storage is not configured: ${reason}`,
    );
  };
  return Object.freeze({
    driver: 'unconfigured',
    configured: false,
    localOnly: false,
    reason,
    put: fail,
    commit: fail,
    markPendingReference: fail,
    clearPendingReference: fail,
    get: fail,
    exists: fail,
    remove: fail,
    list: fail,
  });
}

export function createEvidenceStorage({ env = process.env, rootDir = null } = {}) {
  const config = resolveEvidenceStorageConfig({ env, rootDir });
  if (!config.configured) return createUnconfiguredEvidenceStorage(config.reason);
  return createLocalEvidenceStorage({ rootDir: config.rootDir });
}

export function createLocalEvidenceStorage({ rootDir }) {
  if (typeof rootDir !== 'string' || rootDir.trim().length === 0) {
    throw new TypeError('Local evidence storage requires a root directory');
  }
  const root = resolve(rootDir);
  const stagingRoot = resolve(root, 'staging');

  function committedKeyFor({ kind, sha256, ext }) {
    if (kind !== 'originals' && kind !== 'redacted') {
      throw evidenceStorageError('INVALID_EVIDENCE_KEY', 'Invalid evidence kind', 400);
    }
    if (typeof sha256 !== 'string' || !SHA256_HEX_RE.test(sha256)) {
      throw evidenceStorageError('INVALID_EVIDENCE_KEY', 'Invalid content address', 400);
    }
    if (ext !== 'jpg' && ext !== 'png') {
      throw evidenceStorageError('INVALID_EVIDENCE_KEY', 'Invalid evidence extension', 400);
    }
    if (kind === 'redacted' && ext !== 'png') {
      throw evidenceStorageError('INVALID_EVIDENCE_KEY', 'Redacted derivatives must be PNG', 400);
    }
    return `${kind}/${sha256.slice(0, 2)}/${sha256}.${ext}`;
  }

  function resolveCommittedKey(key) {
    if (typeof key !== 'string' || !COMMITTED_EVIDENCE_KEY_RE.test(key)) {
      throw evidenceStorageError('INVALID_EVIDENCE_KEY', 'Invalid evidence key', 400);
    }
    const full = resolve(root, ...key.split('/'));
    if (!full.startsWith(root + sep)) {
      throw evidenceStorageError('INVALID_EVIDENCE_KEY', 'Evidence path escapes storage root', 400);
    }
    return full;
  }

  function resolveStagingId(stagingId) {
    if (typeof stagingId !== 'string' || !STAGING_ID_RE.test(stagingId)) {
      throw evidenceStorageError('INVALID_EVIDENCE_KEY', 'Invalid staging id', 400);
    }
    const full = resolve(stagingRoot, stagingId);
    if (!full.startsWith(stagingRoot + sep)) {
      throw evidenceStorageError('INVALID_EVIDENCE_KEY', 'Staging path escapes storage root', 400);
    }
    return full;
  }

  function resolveStagingManifestId(stagingId) {
    if (typeof stagingId !== 'string' || !STAGING_ID_RE.test(stagingId)) {
      throw evidenceStorageError('INVALID_EVIDENCE_KEY', 'Invalid staging id', 400);
    }
    const full = resolve(stagingRoot, `${stagingId}.json`);
    if (!full.startsWith(stagingRoot + sep)) {
      throw evidenceStorageError('INVALID_EVIDENCE_KEY', 'Staging path escapes storage root', 400);
    }
    return full;
  }

  function writeStagingManifest(stagingId, key) {
    const manifestPath = resolveStagingManifestId(stagingId);
    const tmp = `${manifestPath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
    writeFileSync(
      tmp,
      JSON.stringify({ version: 1, stagingId, key, createdAt: new Date().toISOString() }),
      { mode: 0o600 },
    );
    renameSync(tmp, manifestPath);
  }

  function readStagingManifest(stagingId) {
    const manifestPath = resolveStagingManifestId(stagingId);
    if (!existsSync(manifestPath)) return null;
    try {
      const parsed = JSON.parse(readFileSync(manifestPath, 'utf8'));
      if (!parsed || parsed.stagingId !== stagingId) return null;
      if (typeof parsed.key !== 'string' || !COMMITTED_EVIDENCE_KEY_RE.test(parsed.key)) return null;
      const createdAtMs = Date.parse(parsed.createdAt ?? '');
      return {
        stagingId,
        key: parsed.key,
        createdAtMs: Number.isFinite(createdAtMs) ? createdAtMs : null,
      };
    } catch {
      return null;
    }
  }

  async function put({ kind, sha256, ext, data } = {}) {
    if (!Buffer.isBuffer(data) || data.length === 0) {
      throw evidenceStorageError('INVALID_EVIDENCE_CONTENT', 'Evidence must be a non-empty Buffer', 400);
    }
    const key = committedKeyFor({ kind, sha256, ext });
    const stagingId = randomBytes(16).toString('hex');
    mkdirSync(stagingRoot, { recursive: true });
    // Write data first, then durable manifest. A manifest is the promotion record
    // used for crash recovery; an orphan data file without manifest is inert.
    writeFileSync(resolveStagingId(stagingId), data, { mode: 0o600 });
    writeStagingManifest(stagingId, key);
    return { key, stagingId };
  }

  function resolvePendingRefId(stagingId) {
    if (typeof stagingId !== 'string' || !STAGING_ID_RE.test(stagingId)) {
      throw evidenceStorageError('INVALID_EVIDENCE_KEY', 'Invalid staging id', 400);
    }
    const full = resolve(stagingRoot, `${stagingId}.ref`);
    if (!full.startsWith(stagingRoot + sep)) {
      throw evidenceStorageError('INVALID_EVIDENCE_KEY', 'Staging path escapes storage root', 400);
    }
    return full;
  }

  function writePendingReference(stagingId, key) {
    const refPath = resolvePendingRefId(stagingId);
    const tmp = `${refPath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
    writeFileSync(
      tmp,
      JSON.stringify({ version: 1, stagingId, key, createdAt: new Date().toISOString() }),
      { mode: 0o600 },
    );
    renameSync(tmp, refPath);
  }

  function readPendingReference(stagingId) {
    const refPath = resolvePendingRefId(stagingId);
    if (!existsSync(refPath)) return null;
    try {
      const parsed = JSON.parse(readFileSync(refPath, 'utf8'));
      if (!parsed || parsed.version !== 1 || parsed.stagingId !== stagingId) return null;
      if (typeof parsed.key !== 'string' || !COMMITTED_EVIDENCE_KEY_RE.test(parsed.key)) return null;
      const createdAtMs = Date.parse(parsed.createdAt ?? '');
      return {
        stagingId,
        key: parsed.key,
        createdAtMs: Number.isFinite(createdAtMs) ? createdAtMs : null,
      };
    } catch {
      return null;
    }
  }

  async function markPendingReference(handle) {
    const stagingId = handle && typeof handle === 'object' ? handle.stagingId : null;
    const key = handle && typeof handle === 'object' ? handle.key : null;
    resolveCommittedKey(key); // validate
    resolvePendingRefId(stagingId);
    mkdirSync(stagingRoot, { recursive: true });
    writePendingReference(stagingId, key);
    return { key, stagingId, pending: true };
  }

  async function clearPendingReference(handle) {
    const stagingId = handle && typeof handle === 'object' ? handle.stagingId : handle;
    try { unlinkSync(resolvePendingRefId(stagingId)); return true; } catch (err) { if (err?.code === 'ENOENT') return false; throw err; }
  }

  async function commit(handle) {
    const stagingId = handle && typeof handle === 'object' ? handle.stagingId : null;
    const requestedKey = handle && typeof handle === 'object' ? handle.key : null;
    const stagedPath = resolveStagingId(stagingId);
    const manifest = readStagingManifest(stagingId);
    const key = manifest?.key ?? requestedKey;
    const finalPath = resolveCommittedKey(key);
    if (!existsSync(stagedPath)) {
      if (existsSync(finalPath)) {
        // Promotion already completed (e.g. crash after rename before manifest cleanup).
        try { unlinkSync(resolveStagingManifestId(stagingId)); } catch (err) { if (err?.code !== 'ENOENT') throw err; }
        return { key, committed: false, deduplicated: true, recovered: true };
      }
      throw evidenceStorageError(
        'EVIDENCE_STAGING_MISSING',
        'Staged evidence object no longer exists',
        409,
      );
    }
    if (requestedKey && key !== requestedKey) {
      throw evidenceStorageError('INVALID_EVIDENCE_KEY', 'Staging manifest key mismatch', 409);
    }
    if (existsSync(finalPath)) {
      // Same content is already committed (content addressing makes this idempotent).
      unlinkSync(stagedPath);
      try { unlinkSync(resolveStagingManifestId(stagingId)); } catch (err) { if (err?.code !== 'ENOENT') throw err; }
      return { key, committed: false, deduplicated: true };
    }
    mkdirSync(dirname(finalPath), { recursive: true });
    renameSync(stagedPath, finalPath);
    try { unlinkSync(resolveStagingManifestId(stagingId)); } catch (err) { if (err?.code !== 'ENOENT') throw err; }
    return { key, committed: true, deduplicated: false };
  }

  async function get(key) {
    return readFileSync(resolveCommittedKey(key));
  }

  async function exists(key) {
    return existsSync(resolveCommittedKey(key));
  }

  function removeStaged(stagingId) {
    const paths = [
      resolveStagingId(stagingId),
      resolveStagingManifestId(stagingId),
      resolvePendingRefId(stagingId),
    ];
    let removed = false;
    for (const path of paths) {
      if (existsSync(path)) {
        unlinkSync(path);
        removed = true;
      }
    }
    // Also remove stray temp sidecar files for this id.
    try {
      for (const name of readdirSync(stagingRoot)) {
        const isTemp =
          (name.startsWith(`${stagingId}.json.`) || name.startsWith(`${stagingId}.ref.`)) &&
          name.endsWith('.tmp');
        if (isTemp) {
          unlinkSync(resolve(stagingRoot, name));
          removed = true;
        }
      }
    } catch (err) {
      if (err?.code !== 'ENOENT') throw err;
    }
    return removed;
  }

  function removeCommitted(key) {
    const path = resolveCommittedKey(key);
    if (!existsSync(path)) return false;
    unlinkSync(path);
    return true;
  }

  async function remove(target) {
    if (target && typeof target === 'object' && target.stagingId) {
      return removeStaged(target.stagingId);
    }
    const value = String(target ?? '');
    if (STAGING_ID_RE.test(value)) return removeStaged(value);
    return removeCommitted(value);
  }

  function listStaging() {
    let names;
    try {
      names = readdirSync(stagingRoot);
    } catch (err) {
      if (err?.code === 'ENOENT') return [];
      throw err;
    }
    const ids = new Set();
    for (const name of names) {
      if (STAGING_ID_RE.test(name)) ids.add(name);
      const m = name.match(/^([a-f0-9]{32})\.json$/);
      if (m) ids.add(m[1]);
      const r = name.match(/^([a-f0-9]{32})\.ref$/);
      if (r) ids.add(r[1]);
    }
    return [...ids].map((id) => {
      const dataPath = resolveStagingId(id);
      const manifestPath = resolveStagingManifestId(id);
      const refPath = resolvePendingRefId(id);
      const dataExists = existsSync(dataPath);
      const manifest = readStagingManifest(id);
      const pending = readPendingReference(id);
      const times = [];
      let bytes = 0;
      if (dataExists) {
        const stats = statSync(dataPath);
        times.push(stats.mtimeMs);
        bytes = stats.size;
      }
      if (existsSync(manifestPath)) times.push(statSync(manifestPath).mtimeMs);
      if (existsSync(refPath)) times.push(statSync(refPath).mtimeMs);
      if (Number.isFinite(manifest?.createdAtMs)) times.push(manifest.createdAtMs);
      if (Number.isFinite(pending?.createdAtMs)) times.push(pending.createdAtMs);
      return {
        area: 'staging',
        id,
        key: manifest?.key ?? pending?.key ?? null,
        bytes,
        modifiedAtMs: times.length > 0 ? Math.max(...times) : Date.now(),
        hasData: dataExists,
        hasManifest: Boolean(manifest),
        hasPendingRef: Boolean(pending),
        pendingKey: pending?.key ?? null,
        pendingAtMs: pending?.createdAtMs ?? null,
      };
    });
  }

  function listCommitted(area) {
    const areaRoot = resolve(root, area);
    let shards;
    try {
      shards = readdirSync(areaRoot);
    } catch (err) {
      if (err?.code === 'ENOENT') return [];
      throw err;
    }
    const entries = [];
    for (const shard of shards) {
      if (!/^[a-f0-9]{2}$/.test(shard)) continue;
      let files;
      try {
        files = readdirSync(resolve(areaRoot, shard));
      } catch (err) {
        if (err?.code === 'ENOENT') continue;
        throw err;
      }
      for (const file of files) {
        const key = `${area}/${shard}/${file}`;
        if (!COMMITTED_EVIDENCE_KEY_RE.test(key)) continue;
        const stats = statSync(resolveCommittedKey(key));
        entries.push({ area, id: key, key, bytes: stats.size, modifiedAtMs: stats.mtimeMs });
      }
    }
    return entries;
  }

  async function list({ area = 'committed' } = {}) {
    if (area === 'staging') return listStaging();
    if (area === 'originals' || area === 'redacted') return listCommitted(area);
    if (area === 'committed') return [...listCommitted('originals'), ...listCommitted('redacted')];
    throw evidenceStorageError('INVALID_EVIDENCE_KEY', `Unknown list area: ${area}`, 400);
  }

  return Object.freeze({
    driver: 'local',
    configured: true,
    rootDir: root,
    localOnly: true,
    put,
    commit,
    markPendingReference,
    clearPendingReference,
    get,
    exists,
    remove,
    list,
  });
}
