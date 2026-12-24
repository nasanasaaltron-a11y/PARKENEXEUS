// Opt-in Real PostgreSQL Integration Suite (Non-Destructive & Disposable DB Only)
// Guards:
// - Requires PARKENEXEUS_TEST_ADMIN_DATABASE_URL pointing to an isolated local/CI test cluster.
// - PARKENEXEUS_REQUIRE_PG_INTEGRATION=true (CI only) turns a missing DSN into a hard failure
//   instead of a skip, so the mandatory CI job cannot pass without executing real SQL.
// - Never executes TRUNCATE or drops pre-existing tables/databases.
// - Creates a brand-new uniquely named database `parkenexeus_ephem_<hex>` with marker verification,
//   runs migrations 001-003 as admin, provisions an ephemeral NOSUPERUSER NOBYPASSRLS NOINHERIT
//   runtime user (or uses distinct PARKENEXEUS_TEST_RUNTIME_DATABASE_URL), asserts admin/owner fail closed
//   while least-privileged runtime roles enforce real PostgreSQL grants & RLS, and drops ONLY the
//   disposable DB & ephemeral role on cleanup.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomBytes, randomUUID } from 'node:crypto';
import pg from 'pg';

import { authenticateRequest } from '../../src/auth.js';
import { assertDisposableDbName, assertSafeDisposableTestTarget } from '../../src/pg-test-guard.js';
import { createPostgresRepository } from '../../src/postgres-repository.js';
import { hashToken } from '../../src/repository.js';
import { createWorkflowService } from '../../src/workflow-service.js';

const { Pool } = pg;
const testAdminUrl =
  typeof process.env.PARKENEXEUS_TEST_ADMIN_DATABASE_URL === 'string'
    ? process.env.PARKENEXEUS_TEST_ADMIN_DATABASE_URL.trim()
    : '';
const testRuntimeUrl =
  typeof process.env.PARKENEXEUS_TEST_RUNTIME_DATABASE_URL === 'string'
    ? process.env.PARKENEXEUS_TEST_RUNTIME_DATABASE_URL.trim()
    : '';
// Set only by the mandatory CI PostgreSQL job. Local runs keep skipping honestly.
const requirePgIntegration = process.env.PARKENEXEUS_REQUIRE_PG_INTEGRATION === 'true';

function buildDbConnectionUrl(baseDsn, { dbName, user = null, password = null }) {
  const u = new URL(baseDsn);
  u.pathname = `/${dbName}`;
  if (user !== null) u.username = encodeURIComponent(user);
  if (password !== null) u.password = encodeURIComponent(password);
  return u.toString();
}

test(
  'PostgreSQL real-DB integration: disposable DB, separated admin/NOBYPASSRLS runtime, SQL RLS/grants, and concurrency',
  {
    skip:
      !testAdminUrl && !requirePgIntegration
        ? 'Set PARKENEXEUS_TEST_ADMIN_DATABASE_URL to an isolated test PostgreSQL server (non-production) to execute real SQL integration tests'
        : false,
  },
  async (t) => {
    if (requirePgIntegration) {
      assert.ok(
        testAdminUrl,
        'PARKENEXEUS_REQUIRE_PG_INTEGRATION=true but PARKENEXEUS_TEST_ADMIN_DATABASE_URL is missing; refusing to skip',
      );
    }
    const disposableDb = `parkenexeus_ephem_${randomBytes(6).toString('hex')}`;
    assertDisposableDbName(disposableDb);
    const disposableRole = `px_rt_${randomBytes(5).toString('hex')}`;
    assert.match(disposableRole, /^px_rt_[a-z0-9]{10}$/);
    const disposablePw = randomBytes(18).toString('hex');
    const markerId = randomUUID();

    await assertSafeDisposableTestTarget({
      adminUrl: testAdminUrl,
      runtimeUrl: testRuntimeUrl || null,
      prodUrl: process.env.DATABASE_URL || null,
      disposableDbName: disposableDb,
      allowNonLocal: process.env.PARKENEXEUS_ALLOW_NONLOCAL_TEST_DB === 'true',
    });

    const maintenancePool = new Pool({ connectionString: testAdminUrl, max: 3 });
    let adminDbPool = null;
    let runtimePoolA = null;
    let runtimePoolB = null;
    let disposableDbCreated = false;
    let runtimeRoleCreated = false;
    let markerInserted = false;

    t.after(async () => {
      try {
        let markerOk = true;
        if (adminDbPool) {
          if (markerInserted) {
            const marker = await adminDbPool
              .query('SELECT marker_id::text AS marker_id FROM _disposable_test_marker WHERE marker_id = $1::uuid', [markerId])
              .catch(() => ({ rowCount: 0, rows: [] }));
            markerOk = marker.rowCount === 1 && marker.rows[0]?.marker_id === markerId;
          }
          await adminDbPool.end().catch(() => {});
          adminDbPool = null;
        }
        if (runtimePoolA) {
          await runtimePoolA.end().catch(() => {});
          runtimePoolA = null;
        }
        if (runtimePoolB) {
          await runtimePoolB.end().catch(() => {});
          runtimePoolB = null;
        }
        if (!markerOk) {
          throw new Error('Disposable DB ownership marker mismatch; refusing to drop database');
        }
        // Never drop anything this test did not create, and re-validate the prefix at drop time.
        if (disposableDbCreated) {
          assertDisposableDbName(disposableDb);
          await maintenancePool.query(
            'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()',
            [disposableDb],
          );
          await maintenancePool.query(`DROP DATABASE IF EXISTS ${disposableDb}`);
          disposableDbCreated = false;
        }
        if (runtimeRoleCreated) {
          await maintenancePool.query(`DROP ROLE IF EXISTS ${disposableRole}`);
          runtimeRoleCreated = false;
        }
      } finally {
        await maintenancePool.end().catch(() => {});
      }
    });

    // Verify disposable DB does not pre-exist before creating it freshly
    const preCheck = await maintenancePool.query(
      'SELECT 1 FROM pg_database WHERE datname = $1',
      [disposableDb],
    );
    assert.equal(preCheck.rowCount, 0, 'Disposable DB must not already exist');
    await maintenancePool.query(`CREATE DATABASE ${disposableDb}`);
    disposableDbCreated = true;

    const adminDbUrl = buildDbConnectionUrl(testAdminUrl, { dbName: disposableDb });
    adminDbPool = new Pool({ connectionString: adminDbUrl, max: 4 });

    // Record disposable marker proving this test owns the newly created database exclusively
    await adminDbPool.query(
      'CREATE TABLE _disposable_test_marker (marker_id UUID PRIMARY KEY, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW())',
    );
    await adminDbPool.query('INSERT INTO _disposable_test_marker (marker_id) VALUES ($1::uuid)', [
      markerId,
    ]);
    markerInserted = true;

    // 1. Run every schema migration in order, strictly as admin/owner
    for (const migrationFile of [
      '001_commercial_schema.sql',
      '002_incidents.sql',
      '003_incident_redaction_replace.sql',
    ]) {
      const ddl = readFileSync(resolve(process.cwd(), 'backend/migrations', migrationFile), 'utf8');
      await adminDbPool.query(ddl);
    }

    // 1b. Migration admin owns the objects; this is the separation the runtime relies on.
    const adminOwned = await adminDbPool.query(
      `SELECT count(*)::int AS owned
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND pg_get_userbyid(c.relowner) = session_user`,
    );
    assert.ok(adminOwned.rows[0].owned > 0, 'Migration admin must own the migrated objects');

    // 2. Provision dedicated non-owner NOBYPASSRLS NOINHERIT runtime principal (or validate provided runtime DSN)
    let activeRuntimeUrl;
    if (testRuntimeUrl) {
      activeRuntimeUrl = buildDbConnectionUrl(testRuntimeUrl, { dbName: disposableDb });
    } else {
      await adminDbPool.query(
        `CREATE ROLE ${disposableRole} NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS NOREPLICATION LOGIN PASSWORD '${disposablePw}'`,
      );
      runtimeRoleCreated = true;
      await adminDbPool.query(
        `GRANT CONNECT ON DATABASE ${disposableDb} TO ${disposableRole};
         GRANT parkenexeus_public_ro, parkenexeus_auth_ro, parkenexeus_verifier_ro, parkenexeus_operator_rw, parkenexeus_curator_rw TO ${disposableRole};`,
      );
      activeRuntimeUrl = buildDbConnectionUrl(testAdminUrl, {
        dbName: disposableDb,
        user: disposableRole,
        password: disposablePw,
      });
    }

    // Seed organizations and users using admin pool (runtime has ZERO write access to organizations/users)
    const opATok = `tok_pg_op_a_${randomBytes(12).toString('hex')}`;
    const opBTok = `tok_pg_op_b_${randomBytes(12).toString('hex')}`;
    const curTok = `tok_pg_cur_${randomBytes(12).toString('hex')}`;

    await adminDbPool.query(
      `INSERT INTO organizations (org_id, name, kind, status) VALUES
       ('org_a', 'PG Test Operator A', 'operator', 'active'),
       ('org_b', 'PG Test Operator B', 'operator', 'active'),
       ('org_cur', 'PG Independent Curators', 'curator', 'active')`,
    );
    await adminDbPool.query(
      `INSERT INTO users (user_id, org_id, role, display_name, token_sha256, status) VALUES
       ('usr_op_a', 'org_a', 'operator', 'Op A', $1, 'active'),
       ('usr_op_b', 'org_b', 'operator', 'Op B', $2, 'active'),
       ('usr_cur_1', 'org_cur', 'curator', 'Curator 1', $3, 'active')`,
      [hashToken(opATok), hashToken(opBTok), hashToken(curTok)],
    );

    // 3. Fail-closed verification: privileged/table-owner admin pool MUST be rejected as runtime repo!
    const privilegedRepo = createPostgresRepository({ pool: adminDbPool });
    await assert.rejects(
      () => privilegedRepo.ping(),
      (e) => e.status === 503 && e.code === 'DATABASE_PRIVILEGE_VIOLATION',
    );

    // 4. Open dual non-owner NOBYPASSRLS NOINHERIT runtime connections
    runtimePoolA = new Pool({ connectionString: activeRuntimeUrl, max: 4 });
    runtimePoolB = new Pool({ connectionString: activeRuntimeUrl, max: 4 });

    // The runtime login itself must be NOSUPERUSER/NOBYPASSRLS/NOINHERIT and own nothing.
    const rtIdentity = await runtimePoolA.query(
      `SELECT current_user AS role_name, r.rolsuper, r.rolbypassrls, r.rolinherit
       FROM pg_roles r WHERE r.rolname = current_user`,
    );
    assert.equal(rtIdentity.rows[0].rolsuper, false, 'runtime login must not be SUPERUSER');
    assert.equal(rtIdentity.rows[0].rolbypassrls, false, 'runtime login must not have BYPASSRLS');
    assert.equal(rtIdentity.rows[0].rolinherit, false, 'runtime login must be NOINHERIT');
    const runtimeOwned = await runtimePoolA.query(
      `SELECT count(*)::int AS owned
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND pg_get_userbyid(c.relowner) = session_user`,
    );
    assert.equal(runtimeOwned.rows[0].owned, 0, 'runtime login must own no migrated objects');

    // No DDL surface: neither tables nor schemas can be created by the runtime login.
    await assert.rejects(
      () => runtimePoolA.query('CREATE TABLE should_not_exist (id int)'),
      /permission denied/,
    );
    await assert.rejects(
      () => runtimePoolA.query('CREATE SCHEMA should_not_exist'),
      /permission denied/,
    );

    // Confirm passive runtime session has NO direct table access under NOINHERIT without SET LOCAL ROLE
    await assert.rejects(() => runtimePoolA.query('SELECT * FROM users'), /permission denied/);
    await assert.rejects(() => runtimePoolA.query('SELECT * FROM audit_log'), /permission denied/);
    await assert.rejects(
      () => runtimePoolA.query('SELECT * FROM facility_submissions'),
      /permission denied/,
    );

    let nowMs = Date.parse('2026-12-23T12:00:00.000Z');
    const signingSecret = randomBytes(32).toString('hex');
    const repoA = createPostgresRepository({ pool: runtimePoolA, now: () => nowMs });
    const repoB = createPostgresRepository({ pool: runtimePoolB, now: () => nowMs });

    // Inside a transaction the kernel role (not the login) is the RLS identity.
    const kernelRole = await repoA.withSessionTx(
      { orgId: 'org_a', role: 'operator', userId: 'usr_op_a' },
      (c) => c.query('SELECT current_user AS role_name'),
    );
    assert.equal(kernelRole.rows[0].role_name, 'parkenexeus_operator_rw');

    const svcA = createWorkflowService({ repo: repoA, getSigningSecret: () => signingSecret, now: () => nowMs });
    const svcB = createWorkflowService({ repo: repoB, getSigningSecret: () => signingSecret, now: () => nowMs });

    assert.equal((await svcA.checkHealth()).ok, true);

    const authA = await authenticateRequest(
      new Request('http://localhost', { headers: { Authorization: `Bearer ${opATok}` } }),
      repoA,
      ['operator'],
    );
    const authB = await authenticateRequest(
      new Request('http://localhost', { headers: { Authorization: `Bearer ${opBTok}` } }),
      repoB,
      ['operator'],
    );
    const authCur = await authenticateRequest(
      new Request('http://localhost', { headers: { Authorization: `Bearer ${curTok}` } }),
      repoA,
      ['curator'],
    );
    assert.equal(authA.ok && authB.ok && authCur.ok, true);

    // 5. Prove PostgreSQL SQL role + RLS separation directly in transactions
    await assert.rejects(
      () =>
        repoA.withSessionTx({ orgId: 'org_a', role: 'operator', userId: 'usr_op_a' }, (c) =>
          c.query('SELECT * FROM users'),
        ),
      (e) => e.status === 403 && e.code === 'RLS_OR_ROLE_DENIED',
    );
    await assert.rejects(
      () =>
        repoA.withSessionTx({ orgId: 'org_a', role: 'operator', userId: 'usr_op_a' }, (c) =>
          c.query('INSERT INTO facility_submissions (submission_id, org_id, facility_id, submitted_by, source_id, source_revision, revision_number, status, record_json) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)', ['s', 'org_b', 'f', 'usr_op_a', 'x', 'r1', 1, 'pending_review', '{}']),
        ),
      (e) => e.status === 403 && e.code === 'RLS_OR_ROLE_DENIED',
    );

    // Lock privileges must not be broadened merely to make allowed workflow queries pass.
    await assert.rejects(
      () => repoA.withSessionTx({ orgId: 'org_cur', role: 'curator', userId: 'usr_cur_1' },
        (c) => c.query('SELECT facility_id FROM facility_registry FOR UPDATE')),
      (e) => e.status === 403 && e.code === 'RLS_OR_ROLE_DENIED',
    );
    await assert.rejects(
      () => repoA.withSessionTx({ orgId: 'org_a', role: 'operator', userId: 'usr_op_a' },
        (c) => c.query('SELECT auth_id FROM curator_authorizations FOR UPDATE')),
      (e) => e.status === 403 && e.code === 'RLS_OR_ROLE_DENIED',
    );
    await assert.rejects(
      () => repoA.withSessionTx({ orgId: 'org_a', role: 'operator', userId: 'usr_op_a' },
        (c) => c.query('SELECT submission_id FROM facility_submissions FOR UPDATE')),
      (e) => e.status === 403 && e.code === 'RLS_OR_ROLE_DENIED',
    );

    // 6. Submit rev-1 as Operator A -> hidden in public store while pending_review & hidden from Org B RLS
    const facId = `fac_pg_${randomUUID().slice(0, 8)}`;
    const sub1 = await svcA.createOrReviseSubmission(
      authA.actor,
      {
        facilityId: facId,
        name: 'PG Verified Lot [TEST]',
        locality: 'Sitabuldi, Nagpur',
        address: 'Zero Mile Road',
        latitude: 21.1498,
        longitude: 79.0806,
        facilityType: 'garage',
        spacesTotal: 60,
        conditions: ['Public 08:00-22:00'],
        sourceRevision: 'rev-1',
        evidence: [{ type: 'operator_auth', reference: 'private-pg-permit.pdf', publicCitation: 'NMC-PG-1' }],
      },
      `nonce-pg-sub1-${randomUUID()}`,
    );
    assert.equal((await svcA.buildPublicStore()).queryFacilities().items.length, 0);
    assert.equal((await svcB.listOrgSubmissions(authB.actor)).submissions.length, 0);

    // 7. Curator approves rev-1 -> public store returns redacted citation only
    await svcA.decideSubmission(
      authCur.actor,
      sub1.submissionId,
      {
        decision: 'approved',
        sourceRight: true,
        operatorAuthorization: true,
        conditionsVerified: true,
        expectedRevision: 1,
        expiresAt: new Date(nowMs + 3 * 3600_000).toISOString(),
      },
      `nonce-pg-cur1-${randomUUID()}`,
    );
    const fac1 = (await svcB.buildPublicStore()).getFacility(facId);
    assert.ok(fac1);
    assert.equal(JSON.stringify(fac1).includes('private-pg-permit.pdf'), false);
    assert.equal(JSON.stringify(fac1).includes('usr_cur_1'), false);

    // 8. Atomic capacity/monotonicity/concurrency race across runtimePoolA & runtimePoolB
    await svcA.recordAggregateOccupancy(
      authA.actor,
      { facilityId: facId, spacesFree: 14, spacesTotal: 60, source: 'Gate', observedAt: new Date(nowMs).toISOString() },
      `nonce-pg-occ1-${randomUUID()}`,
    );
    assert.equal((await svcB.buildPublicStore()).getFacility(facId).availability.spacesFree, 14);

    nowMs += 60_000;
    const race = await Promise.allSettled([
      svcA.createOrReviseSubmission(
        authA.actor,
        {
          facilityId: facId,
          name: 'PG Verified Lot Rev2A',
          locality: 'Sitabuldi, Nagpur',
          address: 'Zero Mile Road',
          latitude: 21.1498,
          longitude: 79.0806,
          spacesTotal: 60,
          expectedRevision: 1,
          sourceRevision: 'rev-2a',
          evidence: [{ type: 'operator_auth', reference: 'private-rev2a.pdf' }],
        },
        `nonce-pg-race-a-${randomUUID()}`,
      ),
      svcB.createOrReviseSubmission(
        authA.actor,
        {
          facilityId: facId,
          name: 'PG Verified Lot Rev2B',
          locality: 'Sitabuldi, Nagpur',
          address: 'Zero Mile Road',
          latitude: 21.1498,
          longitude: 79.0806,
          spacesTotal: 60,
          expectedRevision: 1,
          sourceRevision: 'rev-2b',
          evidence: [{ type: 'operator_auth', reference: 'private-rev2b.pdf' }],
        },
        `nonce-pg-race-b-${randomUUID()}`,
      ),
    ]);
    assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(race.filter((r) => r.status === 'rejected').length, 1);

    const winner = race.find((r) => r.status === 'fulfilled').value;
    // A superseded submission may not be approved and no occupancy may be accepted
    // using an approval bound to the previous revision.
    await assert.rejects(
      () => svcA.decideSubmission(authCur.actor, sub1.submissionId, {
        decision: 'approved', sourceRight: true, operatorAuthorization: true,
        conditionsVerified: true, expectedRevision: 1,
      }, `nonce-pg-cur-stale-${randomUUID()}`),
      (e) => e.status === 409 && e.code === 'CONFLICT',
    );
    await assert.rejects(
      () => svcA.recordAggregateOccupancy(authA.actor, {
        facilityId: facId, spacesFree: 13, spacesTotal: 60, source: 'Gate',
        observedAt: new Date(nowMs).toISOString(),
      }, `nonce-pg-occ-stale-${randomUUID()}`),
      (e) => e.status === 409 && e.code === 'APPROVAL_REVISION_MISMATCH',
    );
    await svcA.decideSubmission(
      authCur.actor,
      winner.submissionId,
      {
        decision: 'approved',
        sourceRight: true,
        operatorAuthorization: true,
        conditionsVerified: true,
        expectedRevision: 2,
      },
      `nonce-pg-cur2-${randomUUID()}`,
    );
    // Prior rev-1 occupancy (14) must NOT resurrect on rev-2
    assert.equal((await svcA.buildPublicStore()).getFacility(facId).availability.state, 'unknown');

    // parkenexeus_public_ro view exposes approved record without reviewed_by or private evidence
    const publicRows = await repoA.queryPublicVerified();
    assert.equal(publicRows.length, 1);
    assert.equal(Object.hasOwn(publicRows[0], 'reviewed_by'), false);

    // Revocation must remove the public facility and reject subsequent occupancy,
    // despite the operator's read-only authorization lookup.
    await svcA.decideSubmission(authCur.actor, winner.submissionId, {
      decision: 'revoked', expectedRevision: 2,
    }, `nonce-pg-revoke-${randomUUID()}`);
    assert.equal((await svcA.buildPublicStore()).queryFacilities().items.length, 0);
    await assert.rejects(
      () => svcA.recordAggregateOccupancy(authA.actor, {
        facilityId: facId, spacesFree: 12, spacesTotal: 60, source: 'Gate',
        observedAt: new Date(nowMs).toISOString(),
      }, `nonce-pg-occ-revoked-${randomUUID()}`),
      (e) => e.status === 409 && e.code === 'FACILITY_NOT_APPROVED',
    );

    // Even admin owner cannot UPDATE audit_log (trg_audit_log_immutable)
    await assert.rejects(() => adminDbPool.query("UPDATE audit_log SET event_type = 'TAMPERED'"));
  },
);
