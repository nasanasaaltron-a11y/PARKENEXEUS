// Mocked runtime-privilege kernel tests for postgres-repository plus static
// least-privilege assertions over the migration SQL. No PostgreSQL server is
// contacted: the pg Pool is faked, and migration checks parse the DDL text.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { createPostgresRepository } from '../../src/postgres-repository.js';

const GOOD_PRIV = Object.freeze({
  is_super: false,
  has_bypassrls: false,
  inherits_roles: false,
  owns_tables: false,
});

function createRecordingPool({ privRow = GOOD_PRIV, connectError = null } = {}) {
  const statements = [];
  return {
    statements,
    async connect() {
      if (connectError) throw connectError;
      return {
        async query(sql, params = []) {
          statements.push({ sql, params });
          if (sql.includes('FROM pg_roles')) return { rows: [privRow], rowCount: 1 };
          return { rows: [], rowCount: 0 };
        },
        released: false,
        release() {
          this.released = true;
        },
      };
    },
  };
}

test('runtime transaction fails closed when the login INHERITs role privileges', async () => {
  const pool = createRecordingPool({ privRow: { ...GOOD_PRIV, inherits_roles: true } });
  const repo = createPostgresRepository({ pool });
  await assert.rejects(
    () => repo.withSessionTx({ role: 'operator', orgId: 'org_a', userId: 'usr_a' }, async () => 'nope'),
    (e) => e.status === 503 && e.code === 'DATABASE_PRIVILEGE_VIOLATION',
  );
  const sql = pool.statements.map((s) => s.sql);
  assert.ok(sql.includes('ROLLBACK'));
  assert.equal(sql.includes('COMMIT'), false);
  assert.equal(sql.some((s) => s.startsWith('SET LOCAL ROLE')), false);
});

test('runtime transaction fails closed when privilege attributes are absent', async () => {
  const pool = createRecordingPool({ privRow: {} });
  const repo = createPostgresRepository({ pool });
  await assert.rejects(
    () => repo.ping(),
    (e) => e.status === 503 && e.code === 'DATABASE_PRIVILEGE_VIOLATION',
  );
});

test('runtime transaction pins search_path before switching to the exact kernel role', async () => {
  const expectedRoleByLogical = {
    public_ro: 'parkenexeus_public_ro',
    auth_ro: 'parkenexeus_auth_ro',
    verifier_ro: 'parkenexeus_verifier_ro',
    operator: 'parkenexeus_operator_rw',
    curator: 'parkenexeus_curator_rw',
  };
  for (const [logicalRole, pgRole] of Object.entries(expectedRoleByLogical)) {
    const pool = createRecordingPool();
    const repo = createPostgresRepository({ pool });
    await repo.withSessionTx(
      { role: logicalRole, orgId: 'org_a', userId: 'usr_a' },
      async () => 'ok',
    );
    const sql = pool.statements.map((s) => s.sql);
    const searchPathIdx = sql.indexOf('SET LOCAL search_path = public, pg_catalog, pg_temp');
    const privIdx = sql.findIndex((s) => s.includes('FROM pg_roles'));
    const roleIdx = sql.indexOf(`SET LOCAL ROLE ${pgRole}`);
    const commitIdx = sql.indexOf('COMMIT');
    assert.ok(searchPathIdx >= 0, `missing search_path pin for ${logicalRole}`);
    assert.ok(privIdx > searchPathIdx, 'privilege check must run after search_path pin');
    assert.ok(roleIdx > privIdx, 'role switch must run after the privilege check');
    assert.ok(commitIdx > roleIdx, 'commit must come last');

    const setConfigs = pool.statements.filter((s) => s.sql.includes('set_config'));
    assert.equal(setConfigs.length, 2);
    assert.deepEqual(setConfigs[0].params, ['org_a']);
    assert.deepEqual(setConfigs[1].params, ['usr_a']);
  }
});

test('unknown logical roles are rejected before any connection is made', async () => {
  const pool = createRecordingPool();
  const repo = createPostgresRepository({ pool });
  await assert.rejects(
    () => repo.withSessionTx({ role: 'session_user_spoof' }, async () => 'nope'),
    (e) => e.status === 403 && e.code === 'UNAUTHORIZED_SQL_ROLE',
  );
  assert.equal(pool.statements.length, 0);
});

test('pool connection failures surface as sanitized 503 DATABASE_UNAVAILABLE', async () => {
  const pool = createRecordingPool({ connectError: new Error('connect ECONNREFUSED secret-host') });
  const repo = createPostgresRepository({ pool });
  await assert.rejects(
    () => repo.ping(),
    (e) =>
      e.status === 503 &&
      e.code === 'DATABASE_UNAVAILABLE' &&
      e.message.includes('secret-host') === false,
  );
});

test('migration SQL keeps DDL/ownership out of runtime roles and keys RLS on current_user', () => {
  const ddl = readFileSync(
    resolve(process.cwd(), 'backend/migrations/001_commercial_schema.sql'),
    'utf8',
  );

  // No shared-database destructive statements may ever live in the migration.
  assert.equal(/\bTRUNCATE\b/i.test(ddl), false);
  assert.equal(/\bDROP\s+DATABASE\b/i.test(ddl), false);

  // Runtime roles are NOLOGIN group roles with no escalation attributes.
  for (const role of [
    'parkenexeus_public_ro',
    'parkenexeus_auth_ro',
    'parkenexeus_verifier_ro',
    'parkenexeus_operator_rw',
    'parkenexeus_curator_rw',
  ]) {
    assert.ok(
      ddl.includes(
        `ALTER ROLE ${role} NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS NOREPLICATION`,
      ),
      `missing attribute enforcement for ${role}`,
    );
  }

  // No DDL surface for runtime roles in schema or database.
  assert.ok(ddl.includes('REVOKE CREATE ON SCHEMA public FROM PUBLIC'));
  assert.ok(ddl.includes("REVOKE CREATE ON DATABASE %I FROM PUBLIC"));

  const grantLines = ddl.split('\n').filter((line) => /^\s*GRANT\b/i.test(line));
  assert.ok(grantLines.length > 0);
  for (const line of grantLines) {
    assert.equal(
      /\b(ALL|CREATE|TRIGGER|REFERENCES|TRUNCATE)\b/i.test(line),
      false,
      `runtime grant must not include DDL: ${line.trim()}`,
    );
    assert.equal(/WITH\s+GRANT\s+OPTION/i.test(line), false, line);
    if (/\bDELETE\b/i.test(line)) {
      assert.ok(line.includes('request_nonces'), `DELETE granted outside nonces: ${line.trim()}`);
    }
    if (/\bUPDATE\b/i.test(line)) {
      assert.equal(/audit_log/i.test(line), false, `audit_log must stay append-only: ${line.trim()}`);
    }
  }
  assert.equal(/OWNER\s+TO\s+parkenexeus_/i.test(ddl), false);

  // public_ro reads only the sanitized public view, never raw occupancy rows.
  assert.equal(
    /GRANT[^;]*occupancy_observations[^;]*TO\s+parkenexeus_public_ro/i.test(ddl),
    false,
  );
  assert.ok(ddl.includes('GRANT SELECT ON public_verified_facilities TO parkenexeus_public_ro'));
  assert.equal(/GRANT[^;]*audit_log[^;]*TO\s+parkenexeus_operator_rw/i.test(ddl), false);

  // Every RLS policy gates roles on the unspoofable kernel current_user, never a GUC role flag.
  const policies = ddl.match(/CREATE POLICY[\s\S]*?;/g) ?? [];
  assert.ok(policies.length >= 9, `expected at least 9 policies, parsed ${policies.length}`);
  for (const policy of policies) {
    assert.equal(policy.includes('session_user'), false, policy);
    assert.equal(/app\.current_(?!org_id|user_id)/.test(policy), false, policy);
    const usesGuc = policy.includes('current_setting(');
    if (usesGuc) {
      assert.ok(policy.includes('current_user'), 'GUC-scoped policy must still gate on current_user');
    }
  }
  assert.ok(policies.some((p) => p.includes("current_user = 'parkenexeus_operator_rw'")));
  assert.ok(policies.some((p) => p.includes("current_user = 'parkenexeus_curator_rw'")));
});

function createReconcilePool({ failOnUnlock = false } = {}) {
  const statements = [];
  const releases = [];
  return {
    statements,
    releases,
    async connect() {
      return {
        async query(sql, params = []) {
          statements.push({ sql, params });
          if (failOnUnlock && sql.includes('pg_advisory_unlock')) {
            throw new Error('simulated unlock failure [TEST]');
          }
          if (sql.includes('FROM pg_roles')) return { rows: [GOOD_PRIV], rowCount: 1 };
          if (sql.includes('FROM incident_reports r')) {
            return {
              rows: [
                {
                  report_id: 'inc_1',
                  review_status: 'approved',
                  reviewed_at: new Date('2026-01-01T00:00:00.000Z'),
                  updated_at: new Date('2026-01-01T00:00:00.000Z'),
                  original_key: `originals/aa/${'a'.repeat(64)}.png`,
                  redacted_key: null,
                },
              ],
              rowCount: 1,
            };
          }
          return { rows: [], rowCount: 0 };
        },
        release(err) {
          releases.push(err);
        },
      };
    },
  };
}

test('reconciliation lock runs under the curator role inside a repeatable-read transaction and unlocks', async () => {
  const pool = createReconcilePool();
  const repo = createPostgresRepository({ pool });
  const result = await repo.withEvidenceReconcileLock(async (lockedRepo) => {
    return lockedRepo.listIncidentEvidenceForReconciliation();
  });
  assert.equal(result.length, 1);
  assert.equal(result[0].photos[0].originalKey, `originals/aa/${'a'.repeat(64)}.png`);

  const sql = pool.statements.map((statement) => statement.sql);
  const lockIdx = sql.indexOf('SELECT pg_advisory_lock(88002)');
  const beginIdx = sql.indexOf('BEGIN ISOLATION LEVEL REPEATABLE READ');
  const searchPathIdx = sql.indexOf('SET LOCAL search_path = public, pg_catalog, pg_temp');
  const privIdx = sql.findIndex((statement) => statement.includes('FROM pg_roles'));
  const roleIdx = sql.indexOf('SET LOCAL ROLE parkenexeus_curator_rw');
  const selectIdx = sql.findIndex((statement) => statement.includes('FROM incident_reports r'));
  const commitIdx = sql.indexOf('COMMIT');
  const unlockIdx = sql.indexOf('SELECT pg_advisory_unlock(88002)');

  assert.ok(lockIdx >= 0, 'session advisory lock must be acquired');
  assert.ok(beginIdx > lockIdx, 'transaction must start while holding the advisory lock');
  assert.ok(searchPathIdx > beginIdx, 'search_path must be pinned inside the transaction');
  assert.ok(privIdx > searchPathIdx, 'privilege check must run after the search_path pin');
  assert.ok(roleIdx > privIdx, 'curator role switch must run after the privilege check');
  assert.ok(selectIdx > roleIdx, 'evidence query must run as the curator role');
  assert.ok(commitIdx > selectIdx, 'commit must follow the locked work');
  assert.ok(unlockIdx > commitIdx, 'advisory lock must be released after commit');
  assert.equal(sql.some((statement) => statement.includes('app.org_id')), false);
  assert.ok(
    sql.some(
      (statement) =>
        statement.includes("set_config('app.current_org_id'") &&
        statement.includes("set_config('app.current_user_id'"),
    ),
  );
  assert.equal(pool.releases.length, 1);
  assert.equal(pool.releases[0], undefined);
});

test('reconciliation lock rolls back, unlocks, and destroys the connection when work or unlock fails', async () => {
  const workFailurePool = createReconcilePool();
  const workFailureRepo = createPostgresRepository({ pool: workFailurePool });
  await assert.rejects(
    () =>
      workFailureRepo.withEvidenceReconcileLock(async () => {
        throw new Error('reconcile work failed [TEST]');
      }),
    (e) => e.status === 503 && e.code === 'DATABASE_UNAVAILABLE',
  );
  const workSql = workFailurePool.statements.map((statement) => statement.sql);
  assert.ok(workSql.includes('ROLLBACK'));
  assert.equal(workSql.includes('COMMIT'), false);
  assert.ok(workSql.includes('SELECT pg_advisory_unlock(88002)'));
  assert.equal(workFailurePool.releases.length, 1);

  const unlockFailurePool = createReconcilePool({ failOnUnlock: true });
  const unlockFailureRepo = createPostgresRepository({ pool: unlockFailurePool });
  const outcome = await unlockFailureRepo.withEvidenceReconcileLock(async () => 'committed');
  assert.equal(outcome, 'committed');
  assert.equal(unlockFailurePool.releases.length, 1);
  assert.ok(
    unlockFailurePool.releases[0] instanceof Error,
    'a connection whose unlock failed must be destroyed, never returned to the pool',
  );
});

test('reconciliation lock fails closed on a privileged runtime connection and still unlocks', async () => {
  const pool = createRecordingPool({ privRow: { ...GOOD_PRIV, is_super: true } });
  const repo = createPostgresRepository({ pool });
  await assert.rejects(
    () => repo.withEvidenceReconcileLock(async () => 'never'),
    (e) => e.status === 503 && e.code === 'DATABASE_PRIVILEGE_VIOLATION',
  );
  const sql = pool.statements.map((statement) => statement.sql);
  assert.ok(sql.includes('ROLLBACK'));
  assert.equal(sql.some((statement) => statement.startsWith('SET LOCAL ROLE')), false);
  assert.ok(sql.includes('SELECT pg_advisory_unlock(88002)'));
  assert.equal(sql.some((statement) => statement.includes('FROM incident_reports r')), false);
});

// Mocked PG only: each writer must acquire the exact reconcile key before promotion,
 // and abort the transaction if promotion fails, without attempting DB mutation.
test('all PostgreSQL incident writers promote while holding reconcile lock and roll back on failure', async () => {
  const actor = { userId: 'test-user', orgId: 'test-org', role: 'curator' };
  for (const method of ['createIncidentReportTx', 'reviewIncidentTx', 'persistIncidentRedactionTx']) {
    const pool = createRecordingPool();
    const repo = createPostgresRepository({ pool });
    let reached = false;
    await assert.rejects(repo[method]({
      actor, nonce: 'isolated-test', nowMs: 0,
      promoteEvidence: async () => {
        reached = true;
        const sql = pool.statements.map((statement) => statement.sql);
        assert.equal(sql.at(-1), 'SELECT pg_advisory_xact_lock(88002)');
        throw Object.assign(new Error('isolated promotion failed'), { code: 'PROMOTION_TEST', status: 503 });
      },
    }), /isolated promotion failed/);
    assert.equal(reached, true, method);
    const sql = pool.statements.map((statement) => statement.sql);
    assert.equal(sql.filter((s) => s.includes('pg_advisory_xact_lock(88002)')).length, 1);
    assert.equal(sql.at(-1), 'ROLLBACK');
    assert.equal(sql.some((s) => /^(INSERT|UPDATE|DELETE)/i.test(s)), false);
  }
});
