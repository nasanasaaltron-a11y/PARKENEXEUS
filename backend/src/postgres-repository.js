// PostgreSQL transactional domain repository targeting backend/migrations/001_commercial_schema.sql.
// Uses SERIALIZABLE isolation, session RLS scoping (SET LOCAL), row-locked facility registry,
// cryptographic HMAC/digest/expiry/capacity/monotonicity/nonce verification inside atomic DB
// transactions, and strict error sanitization (no credentials or raw DSNs exposed).

import { createHash, randomUUID } from 'node:crypto';
import {
  applyAvailabilityFreshness,
  computeApprovedRecordDigest,
  isCanonicalUtcTimestamp,
  isNonEmptyString,
  isValidCuratorAuthorization,
} from './ingest.js';
import { verifyAuthorizationSignature } from './onboarding.js';

function domainError(status, code, message) {
  const err = new Error(message);
  err.status = status;
  err.code = code;
  return err;
}

function toIso(value) {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (isCanonicalUtcTimestamp(trimmed)) return trimmed;
    const ms = Date.parse(trimmed);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }
  return null;
}

function hashAuditEntry(entry, prevHash) {
  return createHash('sha256')
    .update(JSON.stringify({ ...entry, prevHash }))
    .digest('hex');
}

function normalizeDbError(err) {
  if (err && Number.isInteger(err.status) && typeof err.code === 'string') {
    return err;
  }
  const pgCode = err?.code;
  if (pgCode === '40001') {
    return domainError(409, 'SERIALIZATION_CONFLICT', 'Concurrent transaction conflict; retry');
  }
  if (pgCode === '23505') {
    return domainError(409, 'UNIQUE_CONSTRAINT_VIOLATION', 'Conflicting state or duplicate key');
  }
  if (pgCode === '42501') {
    return domainError(403, 'RLS_OR_ROLE_DENIED', 'Database row-level policy denied operation');
  }
  const out = domainError(
    503,
    'DATABASE_UNAVAILABLE',
    'Production database is unreachable, unmigrated, or unavailable',
  );
  return out;
}

const LOGICAL_TO_PG_ROLE = Object.freeze({
  public_ro: 'parkenexeus_public_ro',
  auth_ro: 'parkenexeus_auth_ro',
  verifier_ro: 'parkenexeus_verifier_ro',
  operator: 'parkenexeus_operator_rw',
  admin: 'parkenexeus_operator_rw',
  curator: 'parkenexeus_curator_rw',
});

export function createPostgresRepository({ pool, now = () => Date.now() }) {
  if (!pool || typeof pool.connect !== 'function') {
    throw new TypeError('createPostgresRepository requires a pg-compatible Pool with connect()');
  }

  async function assertRuntimeConnectionAllowed(client) {
    // Fail closed if runtime connection is SUPERUSER, has BYPASSRLS, inherits role
    // privileges, or owns core tables.
    const privRes = await client.query(
      `SELECT
         r.rolsuper AS is_super,
         r.rolbypassrls AS has_bypassrls,
         r.rolinherit AS inherits_roles,
         EXISTS (
           SELECT 1
           FROM pg_class c
           JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = current_schema()
             AND c.relname IN (
               'organizations', 'users', 'facility_registry', 'facility_submissions',
               'facility_evidence', 'curator_authorizations', 'occupancy_observations',
               'request_nonces', 'audit_log', 'incident_reports', 'incident_photos',
               'incident_redactions', 'incident_history'
             )
             AND pg_get_userbyid(c.relowner) = session_user
         ) AS owns_tables
       FROM pg_roles r
       WHERE r.rolname = session_user`,
    );
    const priv = privRes.rows?.[0];
    if (
      !priv ||
      priv.is_super === true ||
      priv.has_bypassrls === true ||
      priv.inherits_roles !== false ||
      priv.owns_tables === true
    ) {
      throw domainError(
        503,
        'DATABASE_PRIVILEGE_VIOLATION',
        'Runtime PostgreSQL connection must be a NOINHERIT non-owner login without SUPERUSER or BYPASSRLS',
      );
    }
  }

  async function withSessionTx({ orgId = '', role = 'public_ro', userId = '' } = {}, fn) {
    const pgRole = LOGICAL_TO_PG_ROLE[role];
    if (!pgRole) {
      throw domainError(403, 'UNAUTHORIZED_SQL_ROLE', 'Requested database role is not allowed');
    }

    let client;
    try {
      client = await pool.connect();
    } catch {
      throw domainError(
        503,
        'DATABASE_UNAVAILABLE',
        'Production database is unreachable or refused connection',
      );
    }

    try {
      await client.query('BEGIN ISOLATION LEVEL SERIALIZABLE');

      // Pin the search path before resolving any object: a schema named after the login
      // (or a session temp schema) must never shadow the public kernel tables.
      await client.query('SET LOCAL search_path = public, pg_catalog, pg_temp');

      await assertRuntimeConnectionAllowed(client);

      // Switch to exact PostgreSQL kernel role (unspoofable current_user in RLS & grants)
      await client.query(`SET LOCAL ROLE ${pgRole}`);
      await client.query("SELECT set_config('app.current_org_id', $1, true)", [String(orgId)]);
      await client.query("SELECT set_config('app.current_user_id', $1, true)", [String(userId)]);
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Ignore rollback cleanup failure
      }
      throw normalizeDbError(err);
    } finally {
      client.release();
    }
  }

  async function consumeNonceTx(client, actorId, nonce, nowMs = now(), ttlSeconds = 3600) {
    if (typeof nonce !== 'string' || nonce.trim().length < 8 || nonce.length > 128) {
      throw domainError(400, 'INVALID_NONCE', 'Valid Idempotency-Key / nonce (8-128 chars) is required');
    }
    const cleanNonce = nonce.trim();
    const nowIso = new Date(nowMs).toISOString();
    const expiresIso = new Date(nowMs + ttlSeconds * 1000).toISOString();

    await client.query('DELETE FROM request_nonces WHERE actor_id = $1 AND expires_at <= $2::timestamptz', [
      actorId,
      nowIso,
    ]);
    const inserted = await client.query(
      `INSERT INTO request_nonces (actor_id, nonce, expires_at)
       VALUES ($1, $2, $3::timestamptz)
       ON CONFLICT (actor_id, nonce) DO NOTHING
       RETURNING nonce`,
      [actorId, cleanNonce, expiresIso],
    );
    if (inserted.rowCount === 0) {
      throw domainError(409, 'REPLAY_DETECTED', 'Duplicate or replayed request nonce');
    }
  }

  async function appendAuditTx(
    client,
    { eventType, actorId, actorRole, orgId, targetType, targetId, detail = {}, nowMs = now() },
  ) {
    await client.query('SELECT pg_advisory_xact_lock(88001)');
    const prevRes = await client.query('SELECT latest_audit_entry_hash() AS entry_hash');
    const prevHash = prevRes.rows?.[0]?.entry_hash ?? '0'.repeat(64);
    const eventId = randomUUID();
    const occurredAt = new Date(nowMs).toISOString();
    const base = {
      eventId,
      timestamp: occurredAt,
      eventType,
      actorId,
      actorRole,
      orgId: orgId ?? null,
      targetType,
      targetId,
      detail,
    };
    const entryHash = hashAuditEntry(base, prevHash);
    await client.query(
      `SELECT append_audit_event(
        $1::uuid, $2::timestamptz, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb
      )`,
      [
        eventId,
        occurredAt,
        eventType,
        actorId,
        actorRole,
        orgId ?? null,
        targetType,
        targetId,
        prevHash,
        entryHash,
        JSON.stringify(detail),
      ],
    );
  }

  async function ping() {
    const res = await withSessionTx({ role: 'public_ro' }, async (client) => {
      const probe = await client.query('SELECT 1 AS ok');
      await client.query('SELECT 1 FROM public_verified_facilities LIMIT 0');
      return probe;
    });
    return { ok: res.rows?.[0]?.ok === 1, mode: 'postgres' };
  }

  async function authenticateTokenHash(presentedHash) {
    return withSessionTx({ role: 'auth_ro' }, async (client) => {
      const res = await client.query('SELECT * FROM resolve_user_by_token_hash($1)', [presentedHash]);
      const row = res.rows?.[0];
      if (!row) return null;
      return {
        user: {
          userId: row.user_id,
          orgId: row.org_id,
          role: row.role,
          displayName: row.display_name,
          tokenSha256: row.token_sha256,
          status: row.status,
        },
        org: {
          orgId: row.org_id,
          name: row.org_name,
          status: row.org_status,
        },
      };
    });
  }

  async function listOrgWorkflowData(orgId) {
    return withSessionTx({ orgId, role: 'operator' }, async (client) => {
      const [subsRes, evdRes, authRes, occRes] = await Promise.all([
        client.query(
          `SELECT s.*
           FROM facility_submissions s
           JOIN facility_registry r
             ON r.facility_id = s.facility_id
            AND r.current_revision_number = s.revision_number
           WHERE s.org_id = $1
           ORDER BY s.updated_at DESC`,
          [orgId],
        ),
        client.query(
          'SELECT * FROM facility_evidence WHERE org_id = $1 ORDER BY created_at DESC',
          [orgId],
        ),
        client.query(
          'SELECT * FROM curator_authorizations WHERE org_id = $1 ORDER BY verified_at DESC',
          [orgId],
        ),
        client.query(
          'SELECT * FROM occupancy_observations WHERE org_id = $1 ORDER BY observed_at DESC LIMIT 100',
          [orgId],
        ),
      ]);

      return {
        submissions: subsRes.rows.map((r) => ({
          submissionId: r.submission_id,
          orgId: r.org_id,
          facilityId: r.facility_id,
          submittedBy: r.submitted_by,
          sourceId: r.source_id,
          sourceRevision: r.source_revision,
          revisionNumber: r.revision_number,
          status: r.status,
          evidenceIds: [],
          record: r.record_json,
          createdAt: toIso(r.created_at),
          updatedAt: toIso(r.updated_at),
        })),
        evidence: evdRes.rows.map((e) => ({
          evidenceId: e.evidence_id,
          submissionId: e.submission_id,
          orgId: e.org_id,
          facilityId: e.facility_id,
          revisionNumber: e.revision_number,
          type: e.evidence_type,
          reference: e.private_reference,
          publicCitation: e.public_citation,
          createdAt: toIso(e.created_at),
          createdBy: e.created_by,
        })),
        authorizations: authRes.rows.map(mapPgAuthRow),
        occupancy: occRes.rows.map((o) => ({
          obsId: o.obs_id,
          facilityId: o.facility_id,
          orgId: o.org_id,
          authId: o.auth_id,
          sourceRevision: o.source_revision,
          revisionNumber: o.revision_number,
          approvedDigest: o.approved_digest,
          spacesFree: o.spaces_free,
          spacesTotal: o.spaces_total,
          source: o.feed_source,
          observedAt: toIso(o.observed_at),
          recordedAt: toIso(o.recorded_at),
          recordedBy: o.recorded_by,
          authorized: o.authorized,
        })),
      };
    });
  }

  async function createOrReviseSubmissionTx({
    actor,
    nonce,
    nowMs,
    nowIso,
    payload,
    facilityId,
    sourceRevision,
    record,
    targetStatus,
    rawEvidence,
  }) {
    return withSessionTx(
      { orgId: actor.orgId, role: actor.role, userId: actor.userId },
      async (client) => {
        await consumeNonceTx(client, actor.userId, nonce, nowMs);

        const regRes = await client.query(
          'SELECT facility_id, org_id, current_revision_number FROM facility_registry WHERE facility_id = $1 FOR UPDATE',
          [facilityId],
        );
        const existingReg = regRes.rows?.[0] ?? null;

        if (existingReg && existingReg.org_id !== actor.orgId) {
          throw domainError(403, 'CROSS_TENANT_FORBIDDEN', 'Facility belongs to another organization');
        }

        let revisionNumber = 1;
        if (existingReg) {
          if (
            payload.expectedRevision !== undefined &&
            payload.expectedRevision !== existingReg.current_revision_number
          ) {
            throw domainError(
              409,
              'CONFLICT',
              'Submission was modified concurrently; refresh and retry',
            );
          }

          const revConflict = await client.query(
            'SELECT 1 FROM facility_submissions WHERE facility_id = $1 AND source_revision = $2 LIMIT 1',
            [facilityId, sourceRevision],
          );
          if (revConflict.rowCount > 0 && payload.allowSameRevision !== true) {
            throw domainError(
              409,
              'DUPLICATE_REVISION',
              'New sourceRevision is required for a revision',
            );
          }

          revisionNumber = existingReg.current_revision_number + 1;
          await client.query(
            `UPDATE facility_registry
             SET current_revision_number = $2, updated_at = $3::timestamptz
             WHERE facility_id = $1`,
            [facilityId, revisionNumber, nowIso],
          );
        } else {
          await client.query(
            `INSERT INTO facility_registry (
              facility_id, org_id, current_revision_number, created_at, updated_at
            ) VALUES ($1, $2, 1, $3::timestamptz, $3::timestamptz)`,
            [facilityId, actor.orgId, nowIso],
          );
        }

        const submissionId = `sub_${randomUUID().slice(0, 12)}`;
        const sourceId = `org_${actor.orgId}`;
        const spacesTotal = record.availability?.spacesTotal ?? null;

        await client.query(
          `INSERT INTO facility_submissions (
            submission_id, org_id, facility_id, submitted_by, source_id,
            source_revision, revision_number, status, approved_capacity,
            record_json, created_at, updated_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::timestamptz,$11::timestamptz)`,
          [
            submissionId,
            actor.orgId,
            facilityId,
            actor.userId,
            sourceId,
            sourceRevision,
            revisionNumber,
            targetStatus,
            spacesTotal,
            JSON.stringify(record),
            nowIso,
          ],
        );

        const evidenceIds = [];
        for (const item of rawEvidence) {
          if (!item || typeof item !== 'object' || !isNonEmptyString(item.type) || !isNonEmptyString(item.reference)) {
            continue;
          }
          const evidenceId = `evd_${randomUUID().slice(0, 12)}`;
          evidenceIds.push(evidenceId);
          await client.query(
            `INSERT INTO facility_evidence (
              evidence_id, submission_id, org_id, facility_id, revision_number,
              evidence_type, private_reference, public_citation, created_by, created_at
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::timestamptz)`,
            [
              evidenceId,
              submissionId,
              actor.orgId,
              facilityId,
              revisionNumber,
              item.type.trim(),
              item.reference.trim(),
              isNonEmptyString(item.publicCitation) ? item.publicCitation.trim() : null,
              actor.userId,
              nowIso,
            ],
          );
        }

        await appendAuditTx(client, {
          eventType: existingReg ? 'FACILITY_REVISED' : 'FACILITY_SUBMITTED',
          actorId: actor.userId,
          actorRole: actor.role,
          orgId: actor.orgId,
          targetType: 'submission',
          targetId: submissionId,
          detail: { facilityId, sourceRevision, revisionNumber, status: targetStatus },
          nowMs,
        });

        return {
          submissionId,
          orgId: actor.orgId,
          facilityId,
          submittedBy: actor.userId,
          sourceId,
          sourceRevision,
          revisionNumber,
          status: targetStatus,
          evidenceIds,
          record,
          createdAt: nowIso,
          updatedAt: nowIso,
        };
      },
    );
  }

  async function listCuratorQueueData() {
    return withSessionTx({ role: 'curator' }, async (client) => {
      const [subsRes, evdRes, authRes, auditRes] = await Promise.all([
        client.query(
          `SELECT s.*
           FROM facility_submissions s
           JOIN facility_registry r
             ON r.facility_id = s.facility_id
            AND r.current_revision_number = s.revision_number
           ORDER BY s.updated_at DESC`,
        ),
        client.query('SELECT * FROM facility_evidence ORDER BY created_at DESC'),
        client.query('SELECT * FROM curator_authorizations ORDER BY verified_at DESC'),
        client.query('SELECT * FROM audit_log ORDER BY seq DESC LIMIT 50'),
      ]);

      return {
        submissions: subsRes.rows.map((r) => ({
          submissionId: r.submission_id,
          orgId: r.org_id,
          facilityId: r.facility_id,
          submittedBy: r.submitted_by,
          sourceId: r.source_id,
          sourceRevision: r.source_revision,
          revisionNumber: r.revision_number,
          status: r.status,
          record: r.record_json,
          createdAt: toIso(r.created_at),
          updatedAt: toIso(r.updated_at),
        })),
        evidence: evdRes.rows.map((e) => ({
          evidenceId: e.evidence_id,
          submissionId: e.submission_id,
          orgId: e.org_id,
          facilityId: e.facility_id,
          revisionNumber: e.revision_number,
          type: e.evidence_type,
          reference: e.private_reference,
          publicCitation: e.public_citation,
          createdAt: toIso(e.created_at),
          createdBy: e.created_by,
        })),
        authorizations: authRes.rows.map((a) => ({
          ...mapPgAuthRow(a),
          signature: a.signature ? `${a.signature.slice(0, 12)}…` : null,
        })),
        auditLog: [...auditRes.rows].reverse().map((entry) => ({
          seq: Number(entry.seq),
          eventId: entry.event_id,
          timestamp: toIso(entry.occurred_at),
          eventType: entry.event_type,
          actorId: entry.actor_id,
          actorRole: entry.actor_role,
          orgId: entry.org_id,
          targetType: entry.target_type,
          targetId: entry.target_id,
          prevHash: entry.prev_hash,
          entryHash: entry.entry_hash,
          detail: entry.detail,
        })),
      };
    });
  }

  async function decideSubmissionTx({
    actor,
    nonce,
    nowMs,
    nowIso,
    submissionId,
    payload,
    decision,
    signingSecret,
    signAuthFn,
  }) {
    return withSessionTx(
      { orgId: actor.orgId, role: actor.role, userId: actor.userId },
      async (client) => {
        await consumeNonceTx(client, actor.userId, nonce, nowMs);

        // Lock only the submission: the curator role intentionally cannot UPDATE the registry.
        const subRes = await client.query(
          `SELECT s.*, r.current_revision_number
           FROM facility_submissions s
           JOIN facility_registry r ON r.facility_id = s.facility_id
           WHERE s.submission_id = $1
           FOR UPDATE OF s`,
          [submissionId],
        );
        const sub = subRes.rows?.[0];
        if (!sub) throw domainError(404, 'NOT_FOUND', 'Submission not found');

        if (sub.submitted_by === actor.userId || sub.org_id === actor.orgId) {
          throw domainError(
            403,
            'SEPARATION_OF_DUTIES',
            'Curator cannot review a submission from their own account or organization',
          );
        }

        if (
          payload.expectedRevision !== undefined &&
          payload.expectedRevision !== sub.revision_number
        ) {
          throw domainError(409, 'CONFLICT', 'Submission revision changed; refresh and retry');
        }
        if (sub.revision_number !== sub.current_revision_number) {
          throw domainError(409, 'CONFLICT', 'Submission revision has been superseded');
        }

        const evRes = await client.query(
          'SELECT evidence_type, private_reference, public_citation FROM facility_evidence WHERE submission_id = $1',
          [submissionId],
        );
        const subEvidence = evRes.rows.map((e) => ({
          type: e.evidence_type,
          reference: e.private_reference,
          publicCitation: e.public_citation,
        }));

        if (decision === 'approved') {
          if (
            payload.sourceRight !== true ||
            payload.operatorAuthorization !== true ||
            payload.conditionsVerified !== true ||
            subEvidence.length === 0
          ) {
            throw domainError(
              400,
              'APPROVAL_INCOMPLETE',
              'Approval requires sourceRight, operatorAuthorization, conditionsVerified, and attached evidence',
            );
          }
          if (payload.expiresAt && !isCanonicalUtcTimestamp(payload.expiresAt)) {
            throw domainError(400, 'INVALID_EXPIRY', 'expiresAt must be a canonical UTC timestamp');
          }
        }

        // Supersede or revoke any prior active authorizations before inserting new row
        if (decision === 'revoked') {
          await client.query(
            `UPDATE curator_authorizations
             SET revoked_at = COALESCE(revoked_at, $2::timestamptz),
                 revoked_by = COALESCE(revoked_by, $3)
             WHERE facility_id = $1 AND revoked_at IS NULL AND superseded_at IS NULL`,
            [sub.facility_id, nowIso, actor.userId],
          );
        } else {
          await client.query(
            `UPDATE curator_authorizations
             SET superseded_at = COALESCE(superseded_at, $2::timestamptz)
             WHERE facility_id = $1 AND superseded_at IS NULL AND revoked_at IS NULL`,
            [sub.facility_id, nowIso],
          );
        }

        const flags = {
          sourceRight: payload.sourceRight === true,
          operatorAuthorization: payload.operatorAuthorization === true,
          conditionsVerified: payload.conditionsVerified === true,
        };
        const record = sub.record_json;
        const approvedDigest = computeApprovedRecordDigest(record, flags);
        const sourceId = sub.source_id;
        const authId = `auth_${randomUUID().slice(0, 12)}`;
        const reason = isNonEmptyString(payload.reason) ? payload.reason.trim() : null;

        const authRecord = {
          authId,
          facilityId: sub.facility_id,
          orgId: sub.org_id,
          sourceId,
          sourceRevision: sub.source_revision,
          revisionNumber: sub.revision_number,
          approvedDigest,
          decision,
          sourceRight: flags.sourceRight,
          operatorAuthorization: flags.operatorAuthorization,
          conditionsVerified: flags.conditionsVerified,
          evidence: subEvidence,
          verifiedAt: nowIso,
          reviewedBy: actor.userId,
          ...(payload.expiresAt ? { expiresAt: payload.expiresAt } : {}),
          ...(decision === 'revoked' ? { revokedAt: nowIso, revokedBy: actor.userId } : {}),
        };
        authRecord.signature = signAuthFn(authRecord, signingSecret);

        await client.query(
          `INSERT INTO curator_authorizations (
            auth_id, facility_id, org_id, source_id, source_revision, revision_number,
            approved_digest, decision, source_right, operator_authorization, conditions_verified,
            public_evidence, verified_at, reviewed_by, expires_at, revoked_at, revoked_by, reason, signature
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13::timestamptz,$14,$15::timestamptz,$16::timestamptz,$17,$18,$19)`,
          [
            authRecord.authId,
            authRecord.facilityId,
            authRecord.orgId,
            authRecord.sourceId,
            authRecord.sourceRevision,
            authRecord.revisionNumber,
            authRecord.approvedDigest,
            authRecord.decision,
            authRecord.sourceRight,
            authRecord.operatorAuthorization,
            authRecord.conditionsVerified,
            JSON.stringify(subEvidence.map((e) => ({ type: e.type, reference: e.reference, publicCitation: e.publicCitation }))),
            authRecord.verifiedAt,
            authRecord.reviewedBy,
            authRecord.expiresAt ?? null,
            authRecord.revokedAt ?? null,
            authRecord.revokedBy ?? null,
            reason,
            authRecord.signature,
          ],
        );

        await client.query(
          `UPDATE facility_submissions
           SET status = $2, updated_at = $3::timestamptz
           WHERE submission_id = $1`,
          [submissionId, decision, nowIso],
        );

        await appendAuditTx(client, {
          eventType:
            decision === 'approved'
              ? 'FACILITY_APPROVED'
              : decision === 'revoked'
                ? 'FACILITY_REVOKED'
                : 'FACILITY_REJECTED',
          actorId: actor.userId,
          actorRole: actor.role,
          orgId: actor.orgId,
          targetType: 'authorization',
          targetId: authRecord.authId,
          detail: {
            facilityId: sub.facility_id,
            submissionId,
            revisionNumber: sub.revision_number,
            approvedDigest: authRecord.approvedDigest,
            reason,
          },
          nowMs,
        });

        return authRecord;
      },
    );
  }

  async function recordOccupancyTx({
    actor,
    nonce,
    obsId = `obs_${randomUUID().slice(0, 12)}`,
    facilityId,
    spacesFree,
    spacesTotal,
    feedSource,
    observedAt,
    signingSecret,
    nowMs = now(),
    authId = null,
    sourceRevision = null,
    revisionNumber = null,
    approvedDigest = null,
  }) {
    if (!isNonEmptyString(signingSecret)) {
      throw domainError(
        503,
        'SIGNING_NOT_CONFIGURED',
        'CURATOR_SIGNING_SECRET is required on server; fail-closed',
      );
    }

    return withSessionTx(
      { orgId: actor.orgId, role: actor.role, userId: actor.userId },
      async (client) => {
        await consumeNonceTx(client, actor.userId, nonce, nowMs);

        // Operators may lock their registry row, but cannot UPDATE curator-reviewed submissions.
        const subRes = await client.query(
          `SELECT s.*
           FROM facility_registry r
           JOIN facility_submissions s
             ON s.facility_id = r.facility_id
            AND s.revision_number = r.current_revision_number
           WHERE r.facility_id = $1
           FOR UPDATE OF r`,
          [facilityId],
        );
        const subRow = subRes.rows?.[0];
        if (!subRow) {
          throw domainError(404, 'NOT_FOUND', 'Facility submission not found');
        }
        if (subRow.org_id !== actor.orgId) {
          throw domainError(
            403,
            'CROSS_TENANT_FORBIDDEN',
            'Cannot update occupancy for another organization',
          );
        }

        // Read approvals within the SERIALIZABLE snapshot; operators cannot UPDATE approval rows.
        const authRes = await client.query(
          `SELECT *
           FROM curator_authorizations
           WHERE facility_id = $1
             AND revoked_at IS NULL
             AND superseded_at IS NULL`,
          [facilityId],
        );
        if (authRes.rows.length === 0) {
          throw domainError(
            409,
            'FACILITY_NOT_APPROVED',
            'Occupancy updates require an active curator approval',
          );
        }
        if (authRes.rows.length > 1) {
          throw domainError(
            409,
            'APPROVAL_CONFLICT',
            'Conflicting authorizations detected; quarantined',
          );
        }

        const active = authRes.rows[0];
        const activeAuth = mapPgAuthRow(active);

        if (activeAuth.orgId !== actor.orgId) {
          throw domainError(403, 'CROSS_TENANT_FORBIDDEN', 'Authorization organization mismatch');
        }
        if (!isValidCuratorAuthorization(activeAuth, nowMs)) {
          throw domainError(
            409,
            'APPROVAL_INACTIVE',
            'Approval is rejected, revoked, expired, or invalid',
          );
        }
        if (!verifyAuthorizationSignature(activeAuth, signingSecret)) {
          throw domainError(
            409,
            'INVALID_APPROVAL_SIGNATURE',
            'Curator signature failed verification',
          );
        }
        if (
          subRow.status !== 'approved' ||
          activeAuth.sourceRevision !== subRow.source_revision ||
          activeAuth.revisionNumber !== subRow.revision_number ||
          activeAuth.approvedDigest !== computeApprovedRecordDigest(subRow.record_json, activeAuth)
        ) {
          throw domainError(
            409,
            'APPROVAL_REVISION_MISMATCH',
            'Submission changed since approval; re-approval required before occupancy updates',
          );
        }
        if (
          (authId !== null && activeAuth.authId !== authId) ||
          (sourceRevision !== null && activeAuth.sourceRevision !== sourceRevision) ||
          (revisionNumber !== null && activeAuth.revisionNumber !== revisionNumber) ||
          (approvedDigest !== null && activeAuth.approvedDigest !== approvedDigest)
        ) {
          throw domainError(409, 'APPROVAL_MISMATCH', 'Active signed approval mismatch');
        }

        const approvedCapacity = subRow.record_json?.availability?.spacesTotal ?? subRow.approved_capacity ?? null;
        if (spacesTotal !== undefined && spacesTotal !== null && spacesTotal !== approvedCapacity) {
          throw domainError(
            400,
            'CAPACITY_MISMATCH',
            'Occupancy update cannot alter curator-approved capacity',
          );
        }

        const fresh = applyAvailabilityFreshness(
          {
            state: 'known',
            spacesFree,
            spacesTotal: approvedCapacity,
            source: feedSource,
            observedAt,
          },
          { nowMs },
        );
        if (fresh.state !== 'known') {
          throw domainError(
            400,
            'INVALID_OCCUPANCY',
            'Occupancy observation failed freshness, range, or free <= total validation',
          );
        }

        const latestRes = await client.query(
          `SELECT observed_at FROM occupancy_observations
           WHERE facility_id = $1
           ORDER BY observed_at DESC LIMIT 1`,
          [facilityId],
        );
        const latestIso = toIso(latestRes.rows?.[0]?.observed_at);
        if (latestIso && Date.parse(fresh.observedAt) <= Date.parse(latestIso)) {
          throw domainError(
            409,
            'OUT_OF_ORDER_OBSERVATION',
            'Observation timestamp must be strictly newer than the latest recorded observation',
          );
        }

        const recordedAt = new Date(nowMs).toISOString();
        await client.query(
          `INSERT INTO occupancy_observations (
            obs_id, facility_id, org_id, auth_id, source_revision, revision_number,
            approved_digest, spaces_free, spaces_total, feed_source, observed_at,
            recorded_at, recorded_by, authorized
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::timestamptz,$12::timestamptz,$13,TRUE)`,
          [
            obsId,
            facilityId,
            actor.orgId,
            activeAuth.authId,
            activeAuth.sourceRevision,
            activeAuth.revisionNumber,
            activeAuth.approvedDigest,
            fresh.spacesFree,
            approvedCapacity,
            fresh.source,
            fresh.observedAt,
            recordedAt,
            actor.userId,
          ],
        );

        await appendAuditTx(client, {
          eventType: 'AGGREGATE_OCCUPANCY_RECORDED',
          actorId: actor.userId,
          actorRole: actor.role,
          orgId: actor.orgId,
          targetType: 'facility',
          targetId: facilityId,
          detail: {
            obsId,
            authId: activeAuth.authId,
            sourceRevision: activeAuth.sourceRevision,
            spacesFree: fresh.spacesFree,
            observedAt: fresh.observedAt,
          },
          nowMs,
        });

        return {
          obsId,
          facilityId,
          orgId: actor.orgId,
          authId: activeAuth.authId,
          sourceRevision: activeAuth.sourceRevision,
          revisionNumber: activeAuth.revisionNumber,
          approvedDigest: activeAuth.approvedDigest,
          spacesFree: fresh.spacesFree,
          spacesTotal: approvedCapacity,
          source: fresh.source,
          observedAt: fresh.observedAt,
          recordedAt,
          recordedBy: actor.userId,
          authorized: true,
        };
      },
    );
  }

  async function loadVerifiedPublicState() {
    return withSessionTx({ role: 'verifier_ro' }, async (client) => {
      const res = await client.query('SELECT * FROM get_active_signed_verifications()');

      return res.rows.map((row) => ({
        record: row.record_json,
        auth: mapPgAuthRow(row),
        latestObs: row.obs_id
          ? {
              obsId: row.obs_id,
              spacesFree: row.obs_spaces_free,
              spacesTotal: row.obs_spaces_total,
              source: row.obs_source,
              observedAt: toIso(row.obs_observed_at),
            }
          : null,
      }));
    });
  }

  async function queryPublicVerified() {
    return withSessionTx({ role: 'public_ro' }, async (client) => {
      const res = await client.query('SELECT * FROM public_verified_facilities');
      return res.rows ?? [];
    });
  }

  function incidentRoleFor(actor) {
    return actor?.role === 'curator' ? 'curator' : 'operator';
  }

  async function loadIncidentReportTx(client, reportId, { includeRedactions = true } = {}) {
    const rowRes = await client.query('SELECT * FROM incident_reports WHERE report_id = $1', [
      reportId,
    ]);
    const row = rowRes.rows?.[0];
    if (!row) return null;
    const photos = (
      await client.query('SELECT * FROM incident_photos WHERE report_id = $1 ORDER BY photo_id', [
        reportId,
      ])
    ).rows;
    const photoIds = photos.map((photo) => photo.photo_id);
    const redactions =
      includeRedactions && photoIds.length > 0
        ? (
            await client.query(
              'SELECT * FROM incident_redactions WHERE photo_id = ANY($1::text[]) ORDER BY redaction_id',
              [photoIds],
            )
          ).rows
        : [];
    const history = (
      await client.query(
        'SELECT * FROM incident_history WHERE report_id = $1 ORDER BY history_id',
        [reportId],
      )
    ).rows;
    return mapIncidentReportRow(row, photos, redactions, history);
  }

  async function createIncidentReportTx({ actor, nonce, nowMs, report, promoteEvidence }) {
    return withSessionTx(
      { orgId: actor.orgId, role: incidentRoleFor(actor), userId: actor.userId },
      async (client) => {
        await client.query('SELECT pg_advisory_xact_lock(88002)');
        await promoteEvidence?.();
        await consumeNonceTx(client, actor.userId, nonce, nowMs);
        await client.query(
          `INSERT INTO incident_reports (
             report_id, problem_type, reporter_id, reporter_org_id, facility_id, latitude,
             longitude, accuracy_meters, description, captured_at, submitted_at, geohash7,
             review_status, created_at, updated_at
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::timestamptz,$11::timestamptz,$12,'pending',$11::timestamptz,$11::timestamptz)`,
          [
            report.reportId,
            report.problemType,
            report.reporterId,
            report.reporterOrgId,
            report.facilityId,
            report.location.lat,
            report.location.lon,
            report.location.accuracyMeters,
            report.description,
            report.capturedAt,
            report.submittedAt,
            report.geohash7,
          ],
        );
        for (const photo of report.photos) {
          await client.query(
            `INSERT INTO incident_photos (
               photo_id, report_id, org_id, sha256, original_key, stored_bytes, width,
               height, created_at
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::timestamptz)`,
            [
              photo.photoId,
              report.reportId,
              report.reporterOrgId,
              photo.sha256,
              photo.originalKey,
              photo.bytes,
              photo.width,
              photo.height,
              report.submittedAt,
            ],
          );
        }
        await client.query(
          `INSERT INTO incident_history (
             report_id, org_id, occurred_at, event_type, actor_id, actor_role, detail
           ) VALUES ($1,$2,$3::timestamptz,$4,$5,$6,$7::jsonb)`,
          [
            report.reportId,
            actor.orgId,
            report.submittedAt,
            'SUBMITTED',
            actor.userId,
            actor.role,
            JSON.stringify({ problemType: report.problemType, photoCount: report.photos.length }),
          ],
        );
        await appendAuditTx(client, {
          eventType: 'INCIDENT_REPORTED',
          actorId: actor.userId,
          actorRole: actor.role,
          orgId: actor.orgId,
          targetType: 'incident_report',
          targetId: report.reportId,
          detail: { problemType: report.problemType, photoCount: report.photos.length },
          nowMs,
        });
        return report;
      },
    );
  }

  async function getIncidentReportData({ actor, reportId }) {
    return withSessionTx(
      { orgId: actor.orgId, role: incidentRoleFor(actor), userId: actor.userId },
      async (client) => loadIncidentReportTx(client, reportId, { includeRedactions: actor.role === 'curator' }),
    );
  }

  async function listIncidentReportData({ actor, status = null }) {
    return withSessionTx(
      { orgId: actor.orgId, role: incidentRoleFor(actor), userId: actor.userId },
      async (client) => {
        const params = [];
        let sql = 'SELECT report_id FROM incident_reports';
        if (status) {
          params.push(status);
          sql += ' WHERE review_status = $1';
        }
        sql += ' ORDER BY submitted_at DESC, report_id ASC LIMIT 100';
        const rows = (await client.query(sql, params)).rows;
        const out = [];
        for (const row of rows) {
          const report = await loadIncidentReportTx(client, row.report_id, {
            includeRedactions: actor.role === 'curator',
          });
          if (report) out.push(report);
        }
        return out;
      },
    );
  }

  async function reviewIncidentTx({
    actor,
    nonce,
    nowMs,
    nowIso,
    reportId,
    decision,
    reason,
    redactions = [],
    freshnessWindowMinutes,
    promoteEvidence,
  }) {
    return withSessionTx(
      { orgId: actor.orgId, role: 'curator', userId: actor.userId },
      async (client) => {
        await client.query('SELECT pg_advisory_xact_lock(88002)');
        await promoteEvidence?.();
        await consumeNonceTx(client, actor.userId, nonce, nowMs);
        const reportRes = await client.query(
          'SELECT * FROM incident_reports WHERE report_id = $1 FOR UPDATE',
          [reportId],
        );
        const row = reportRes.rows?.[0];
        if (!row) throw domainError(404, 'NOT_FOUND', 'Incident report not found');
        if (decision !== 'approved' && decision !== 'rejected') {
          throw domainError(400, 'INVALID_DECISION', 'decision must be approved or rejected');
        }
        if (row.reporter_id === actor.userId) {
          throw domainError(
            403,
            'SEPARATION_OF_DUTIES',
            'Reviewer must be a different person from the reporter',
          );
        }
        if (row.review_status !== 'pending') {
          throw domainError(409, 'ALREADY_REVIEWED', 'Incident report has already been reviewed');
        }

        if (decision === 'approved') {
          for (const entry of redactions) {
            const photoUpdate = await client.query(
              `UPDATE incident_photos
               SET redacted_key = $2, redacted_sha256 = $3, redacted_at = $4::timestamptz, redacted_by = $5
               WHERE photo_id = $1 AND report_id = $6`,
              [
                entry.photoId,
                entry.redactedKey,
                entry.redactedSha256,
                entry.redactedAt,
                entry.redactedBy,
                reportId,
              ],
            );
            if (photoUpdate.rowCount !== 1) {
              throw domainError(
                400,
                'REDACTION_TARGET_MISMATCH',
                'Redacted photo was not updated; no regions were stored',
              );
            }
            for (const box of entry.boxes) {
              await client.query(
                `INSERT INTO incident_redactions (
                   photo_id, org_id, x, y, width, height, created_by, created_at
                 ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::timestamptz)`,
                [
                  entry.photoId,
                  row.reporter_org_id,
                  box.x,
                  box.y,
                  box.width,
                  box.height,
                  actor.userId,
                  nowIso,
                ],
              );
            }
          }
          const unredacted = await client.query(
            'SELECT count(*)::int AS n FROM incident_photos WHERE report_id = $1 AND redacted_key IS NULL',
            [reportId],
          );
          if (unredacted.rows?.[0]?.n > 0) {
            throw domainError(
              400,
              'REDACTION_REQUIRED',
              'Every photo needs a redacted derivative before approval',
            );
          }
        }

        let status = decision;
        let canonicalReportId = null;
        if (decision === 'approved') {
          const dup = await client.query(
            `SELECT report_id, canonical_report_id FROM incident_reports
             WHERE review_status = 'approved' AND canonical_report_id IS NULL
               AND problem_type = $1 AND geohash7 = $2
               AND abs(extract(epoch FROM (captured_at - $3::timestamptz))) <= $4::double precision * 60
             ORDER BY captured_at ASC, report_id ASC
             LIMIT 1`,
            [row.problem_type, row.geohash7, row.captured_at, freshnessWindowMinutes],
          );
          if (dup.rows?.[0]) {
            canonicalReportId = dup.rows[0].canonical_report_id || dup.rows[0].report_id;
            status = 'duplicate';
          }
        }

        await client.query(
          `UPDATE incident_reports
           SET review_status = $2, reviewer_id = $3, reviewed_at = $4::timestamptz,
               review_reason = $5, canonical_report_id = $6, updated_at = $4::timestamptz
           WHERE report_id = $1`,
          [reportId, status, actor.userId, nowIso, reason ?? null, canonicalReportId],
        );
        await client.query(
          `INSERT INTO incident_history (
             report_id, org_id, occurred_at, event_type, actor_id, actor_role, detail
           ) VALUES ($1,$2,$3::timestamptz,$4,$5,$6,$7::jsonb)`,
          [
            reportId,
            row.reporter_org_id,
            nowIso,
            status === 'duplicate'
              ? 'DUPLICATE_LINKED'
              : status === 'approved'
                ? 'REVIEW_APPROVED'
                : 'REVIEW_REJECTED',
            actor.userId,
            actor.role,
            JSON.stringify({ decision, status, canonicalReportId, reason: reason ?? null }),
          ],
        );
        await appendAuditTx(client, {
          eventType: 'INCIDENT_REVIEWED',
          actorId: actor.userId,
          actorRole: actor.role,
          orgId: actor.orgId,
          targetType: 'incident_report',
          targetId: reportId,
          detail: { decision, status, canonicalReportId },
          nowMs,
        });

        return loadIncidentReportTx(client, reportId, { includeRedactions: true });
      },
    );
  }

  async function listApprovedIncidentsForClustering() {
    return withSessionTx({ role: 'curator' }, async (client) => {
      const res = await client.query(
        `SELECT geohash7, problem_type, review_status, canonical_report_id, captured_at, reviewed_at
         FROM incident_reports
         WHERE review_status = 'approved' AND canonical_report_id IS NULL`,
      );
      return res.rows.map((row) => ({
        geohash7: row.geohash7,
        problemType: row.problem_type,
        reviewStatus: row.review_status,
        canonicalReportId: row.canonical_report_id,
        capturedAt: toIso(row.captured_at),
        reviewedAt: toIso(row.reviewed_at),
      }));
    });
  }

  async function listIncidentEvidenceForReconciliationOnClient(client) {
    const res = await client.query(
      `SELECT r.report_id, r.review_status, r.reviewed_at, r.updated_at,
              p.original_key, p.redacted_key
       FROM incident_reports r
       LEFT JOIN incident_photos p ON p.report_id = r.report_id
       ORDER BY r.report_id, p.photo_id`,
    );
    const byReport = new Map();
    for (const row of res.rows) {
      let entry = byReport.get(row.report_id);
      if (!entry) {
        entry = {
          reportId: row.report_id,
          reviewStatus: row.review_status,
          reviewedAt: toIso(row.reviewed_at),
          updatedAt: toIso(row.updated_at),
          photos: [],
        };
        byReport.set(row.report_id, entry);
      }
      if (row.original_key) {
        entry.photos.push({
          originalKey: row.original_key,
          redactedKey: row.redacted_key ?? null,
        });
      }
    }
    return [...byReport.values()];
  }

  async function listIncidentEvidenceForReconciliation() {
    // Standalone snapshot: reuse the reconcile lock path so the lock is held before
    // the transaction snapshot is taken and RLS runs under the curator role.
    return withEvidenceReconcileLock((lockedRepo) =>
      lockedRepo.listIncidentEvidenceForReconciliation(),
    );
  }

  async function withEvidenceReconcileLock(work) {
    let client;
    try {
      client = await pool.connect();
    } catch {
      throw domainError(
        503,
        'DATABASE_UNAVAILABLE',
        'Production database is unreachable or refused connection',
      );
    }

    let lockHeld = false;
    let releaseError;
    try {
      // Session-level advisory lock blocks incident writers (which take xact lock
      // 88002 inside their transactions) across connections. Acquire it before
      // BEGIN so a waiting reconciliation does not sit idle in a transaction.
      await client.query('SELECT pg_advisory_lock(88002)');
      lockHeld = true;
      await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ');
      await client.query('SET LOCAL search_path = public, pg_catalog, pg_temp');
      await assertRuntimeConnectionAllowed(client);
      await client.query(`SET LOCAL ROLE ${LOGICAL_TO_PG_ROLE.curator}`);
      await client.query(
        "SELECT set_config('app.current_org_id', '', true), set_config('app.current_user_id', '', true)",
      );
      const result = await work({
        listIncidentEvidenceForReconciliation: () =>
          listIncidentEvidenceForReconciliationOnClient(client),
      });
      await client.query('COMMIT');
      return result;
    } catch (err) {
      if (lockHeld) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // Ignore rollback cleanup failure
        }
      }
      throw normalizeDbError(err);
    } finally {
      if (lockHeld) {
        try {
          await client.query('SELECT pg_advisory_unlock(88002)');
        } catch (err) {
          // Never return a pooled connection that may still hold the session lock.
          releaseError = err;
        }
      }
      client.release(releaseError);
    }
  }

  async function recordIncidentExportTx({ actor, nonce, reportId, exportId, nowMs }) {
    return withSessionTx(
      { orgId: actor.orgId, role: 'curator', userId: actor.userId },
      async (client) => {
        await consumeNonceTx(client, actor.userId, nonce, nowMs);
        const reportRes = await client.query(
          'SELECT report_id, review_status, canonical_report_id FROM incident_reports WHERE report_id = $1 FOR UPDATE',
          [reportId],
        );
        const row = reportRes.rows?.[0];
        if (!row) throw domainError(404, 'NOT_FOUND', 'Incident report not found');
        if (row.review_status !== 'approved' || row.canonical_report_id) {
          throw domainError(
            409,
            'EXPORT_REQUIRES_APPROVAL',
            'Only an approved non-duplicate report can be exported',
          );
        }
        const unredacted = await client.query(
          'SELECT count(*)::int AS n FROM incident_photos WHERE report_id = $1 AND redacted_key IS NULL',
          [reportId],
        );
        if (unredacted.rows?.[0]?.n > 0) {
          throw domainError(
            409,
            'EXPORT_REQUIRES_REDACTION',
            'Every photo needs a redacted derivative before export',
          );
        }
        await appendAuditTx(client, {
          eventType: 'INCIDENT_EXPORT_DRAFT_CREATED',
          actorId: actor.userId,
          actorRole: actor.role,
          orgId: actor.orgId,
          targetType: 'incident_report',
          targetId: reportId,
          detail: { exportId },
          nowMs,
        });
        return { exportId, reportId };
      },
    );
  }

  async function persistIncidentRedactionTx({
    actor,
    nonce,
    nowMs,
    nowIso,
    reportId,
    photoId,
    redactedKey,
    redactedSha256,
    redactedAt,
    redactedBy,
    boxes = [],
    promoteEvidence,
  }) {
    return withSessionTx(
      { orgId: actor.orgId, role: 'curator', userId: actor.userId },
      async (client) => {
        await client.query('SELECT pg_advisory_xact_lock(88002)');
        await promoteEvidence?.();
        await consumeNonceTx(client, actor.userId, nonce, nowMs);
        const reportRes = await client.query(
          'SELECT report_id, reporter_id, reporter_org_id, review_status FROM incident_reports WHERE report_id = $1 FOR UPDATE',
          [reportId],
        );
        const report = reportRes.rows?.[0];
        if (!report) throw domainError(404, 'NOT_FOUND', 'Incident report not found');
        if (report.reporter_id === actor.userId) {
          throw domainError(
            403,
            'SEPARATION_OF_DUTIES',
            'Reviewer must be a different person from the reporter',
          );
        }
        if (report.review_status !== 'pending') {
          throw domainError(409, 'ALREADY_REVIEWED', 'Incident report has already been reviewed');
        }
        const photoRes = await client.query(
          'SELECT photo_id FROM incident_photos WHERE photo_id = $1 AND report_id = $2 FOR UPDATE',
          [photoId, reportId],
        );
        if (!photoRes.rows?.[0]) throw domainError(404, 'NOT_FOUND', 'Photo not found');

        const photoUpdate = await client.query(
          `UPDATE incident_photos
           SET redacted_key = $2, redacted_sha256 = $3, redacted_at = $4::timestamptz, redacted_by = $5
           WHERE photo_id = $1 AND report_id = $6`,
          [photoId, redactedKey, redactedSha256, redactedAt, redactedBy, reportId],
        );
        if (photoUpdate.rowCount !== 1) {
          throw domainError(
            400,
            'REDACTION_TARGET_MISMATCH',
            'Redacted photo was not updated; no regions were stored',
          );
        }
        await client.query('DELETE FROM incident_redactions WHERE photo_id = $1', [photoId]);
        for (const box of boxes) {
          await client.query(
            `INSERT INTO incident_redactions (
               photo_id, org_id, x, y, width, height, created_by, created_at
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::timestamptz)`,
            [
              photoId,
              report.reporter_org_id,
              box.x,
              box.y,
              box.width,
              box.height,
              actor.userId,
              nowIso,
            ],
          );
        }
        await client.query(
          `INSERT INTO incident_history (
             report_id, org_id, occurred_at, event_type, actor_id, actor_role, detail
           ) VALUES ($1,$2,$3::timestamptz,$4,$5,$6,$7::jsonb)`,
          [
            reportId,
            report.reporter_org_id,
            nowIso,
            'REDACTION_RECORDED',
            actor.userId,
            actor.role,
            JSON.stringify({ photoId, regionCount: boxes.length }),
          ],
        );
        await appendAuditTx(client, {
          eventType: 'INCIDENT_PHOTO_REDACTED',
          actorId: actor.userId,
          actorRole: actor.role,
          orgId: actor.orgId,
          targetType: 'incident_photo',
          targetId: photoId,
          detail: { reportId, regionCount: boxes.length },
          nowMs,
        });
        return loadIncidentReportTx(client, reportId, { includeRedactions: true });
      },
    );
  }

  async function close() {
    if (typeof pool.end === 'function') {
      await pool.end();
    }
  }

  return {
    mode: 'postgres',
    withSessionTx,
    consumeNonceTx,
    ping,
    authenticateTokenHash,
    listOrgWorkflowData,
    createOrReviseSubmissionTx,
    listCuratorQueueData,
    decideSubmissionTx,
    recordOccupancyTx,
    loadVerifiedPublicState,
    queryPublicVerified,
    createIncidentReportTx,
    getIncidentReportData,
    listIncidentReportData,
    reviewIncidentTx,
    listApprovedIncidentsForClustering,
    recordIncidentExportTx,
    persistIncidentRedactionTx,
    listIncidentEvidenceForReconciliation,
    withEvidenceReconcileLock,
    close,
  };
}

function mapIncidentReportRow(row, photos = [], redactions = [], history = []) {
  return {
    reportId: row.report_id,
    problemType: row.problem_type,
    reporterId: row.reporter_id,
    reporterOrgId: row.reporter_org_id,
    facilityId: row.facility_id,
    location: {
      lat: row.latitude,
      lon: row.longitude,
      accuracyMeters: row.accuracy_meters,
    },
    description: row.description,
    capturedAt: toIso(row.captured_at),
    submittedAt: toIso(row.submitted_at),
    geohash7: row.geohash7,
    photos: photos.map((photo) => ({
      photoId: photo.photo_id,
      sha256: photo.sha256,
      originalKey: photo.original_key,
      bytes: photo.stored_bytes,
      width: photo.width,
      height: photo.height,
      redactedKey: photo.redacted_key,
      redactedSha256: photo.redacted_sha256,
      redactedAt: toIso(photo.redacted_at),
      redactedBy: photo.redacted_by,
      redactions: redactions
        .filter((box) => box.photo_id === photo.photo_id)
        .map((box) => ({
          x: Number(box.x),
          y: Number(box.y),
          width: Number(box.width),
          height: Number(box.height),
        })),
    })),
    review: {
      status: row.review_status,
      reviewerId: row.reviewer_id,
      reviewedAt: toIso(row.reviewed_at),
      reason: row.review_reason,
      canonicalReportId: row.canonical_report_id,
    },
    history: history.map((entry) => ({
      at: toIso(entry.occurred_at),
      event: entry.event_type,
      actorId: entry.actor_id,
      actorRole: entry.actor_role,
      detail: entry.detail,
    })),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function mapPgAuthRow(row) {
  return {
    authId: row.auth_id,
    facilityId: row.facility_id,
    orgId: row.org_id,
    sourceId: row.source_id,
    sourceRevision: row.source_revision,
    revisionNumber: row.revision_number,
    approvedDigest: row.approved_digest,
    decision: row.decision,
    sourceRight: row.source_right,
    operatorAuthorization: row.operator_authorization,
    conditionsVerified: row.conditions_verified,
    evidence: Array.isArray(row.public_evidence) ? row.public_evidence : [],
    verifiedAt: toIso(row.verified_at),
    reviewedBy: row.reviewed_by,
    ...(row.expires_at ? { expiresAt: toIso(row.expires_at) } : {}),
    ...(row.revoked_at ? { revokedAt: toIso(row.revoked_at), revokedBy: row.revoked_by } : {}),
    signature: row.signature,
  };
}
