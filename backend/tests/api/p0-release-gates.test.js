import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';

import { createEmptyRepositoryState, createRepository, hashToken } from '../../src/repository.js';
import { createWorkflowService } from '../../src/workflow-service.js';
import { createPostgresRepository } from '../../src/postgres-repository.js';
import { createWorkflowRepositoryFromEnv, resolveRepositoryMode } from '../../src/repository-factory.js';
import { createStore } from '../../src/store.js';
import { computeApprovedRecordDigest } from '../../src/ingest.js';
import { signAuthorizationDecision } from '../../src/onboarding.js';
import { authenticateRequest } from '../../src/auth.js';
import { assertSafeDisposableTestTarget } from '../../src/pg-test-guard.js';

function createSeededTestRepo(dbFile) {
  const opAToken = `tok_op_a_${randomBytes(8).toString('hex')}`;
  const opBToken = `tok_op_b_${randomBytes(8).toString('hex')}`;
  const curToken = `tok_cur_${randomBytes(8).toString('hex')}`;

  const initial = createEmptyRepositoryState();
  initial.organizations = [
    { orgId: 'org_a', name: 'Org A Parking', kind: 'operator', status: 'active' },
    { orgId: 'org_b', name: 'Org B Parking', kind: 'operator', status: 'active' },
    { orgId: 'org_cur', name: 'Independent Curators', kind: 'curator', status: 'active' },
  ];
  initial.users = [
    {
      userId: 'usr_a',
      orgId: 'org_a',
      role: 'operator',
      displayName: 'Op A',
      tokenSha256: hashToken(opAToken),
      status: 'active',
    },
    {
      userId: 'usr_b',
      orgId: 'org_b',
      role: 'operator',
      displayName: 'Op B',
      tokenSha256: hashToken(opBToken),
      status: 'active',
    },
    {
      userId: 'usr_cur',
      orgId: 'org_cur',
      role: 'curator',
      displayName: 'Curator',
      tokenSha256: hashToken(curToken),
      status: 'active',
    },
  ];
  const repo = createRepository({ dbFile, initialState: initial });
  repo.runTransaction(() => {});
  return { repo, opAToken, opBToken, curToken };
}

test('P0: signed authorization required and demo records disabled when allowDemo is false', () => {
  const secret = randomBytes(32).toString('hex');
  const fac = {
    id: 'fac_static_unsigned',
    name: 'Legacy Unsigned Static',
    displayName: 'Legacy Unsigned Static',
    locality: 'Sitabuldi',
    address: 'Plot 1',
    latitude: 21.145,
    longitude: 79.082,
    facilityType: 'surface',
    operator: { name: 'Legacy Op', authorizationVerified: false },
    conditions: ['Public'],
    availability: { state: 'unknown', spacesFree: null, spacesTotal: 25, source: null, observedAt: null },
    sourceRevision: 'rev-legacy',
    source: { id: 'src_legacy', name: 'Legacy', url: '', license: 'Test', attribution: 'Test', retrievedAt: '2026-12-23T00:00:00.000Z' },
    isDemo: false,
  };
  const unsignedAuth = {
    facilityId: 'fac_static_unsigned',
    sourceId: 'src_legacy',
    sourceRevision: 'rev-legacy',
    approvedDigest: computeApprovedRecordDigest(fac, {
      sourceRight: true,
      operatorAuthorization: true,
      conditionsVerified: true,
    }),
    decision: 'approved',
    sourceRight: true,
    operatorAuthorization: true,
    conditionsVerified: true,
    evidence: [{ type: 'operator_auth', reference: 'doc-1', publicCitation: 'cite-1' }],
    verifiedAt: '2026-12-23T01:00:00.000Z',
    // No HMAC signature!
  };
  const demoFac = {
    ...fac,
    id: 'fac_demo_002',
    name: 'Demo Lot',
    displayName: 'Demo Lot',
    isDemo: true,
  };

  const prodStore = createStore({
    facilities: [fac],
    authorizations: [unsignedAuth],
    demoFacilities: [demoFac],
    allowDemo: false,
    requireSignedAuthorizations: true,
    signingSecret: secret,
    now: () => Date.parse('2026-12-23T02:00:00.000Z'),
  });

  assert.equal(prodStore.dataMode(), 'unpopulated');
  const q = prodStore.queryFacilities({ includeDemo: true });
  assert.equal(q.items.length, 0);
  assert.equal(q.meta.demoIncluded, false);
  assert.equal(prodStore.getFacility('fac_static_unsigned'), null);
  assert.equal(prodStore.getFacility('fac_demo_002'), null);
});

test('P0: occupancy write/read strictly binds active approval, capacity, monotonicity, expiry, and revision non-resurrection', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'parkenexeus-p0-bind-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbFile = join(dir, 'bind.json');
  const { repo, opAToken, opBToken, curToken } = createSeededTestRepo(dbFile);

  let nowMs = Date.parse('2026-12-23T10:00:00.000Z');
  const signingSecret = randomBytes(32).toString('hex');
  const service = createWorkflowService({
    repo,
    getSigningSecret: () => signingSecret,
    now: () => nowMs,
  });

  const actorA = (
    await authenticateRequest(
      new Request('http://localhost', { headers: { Authorization: `Bearer ${opAToken}` } }),
      repo,
      ['operator'],
    )
  ).actor;
  const actorB = (
    await authenticateRequest(
      new Request('http://localhost', { headers: { Authorization: `Bearer ${opBToken}` } }),
      repo,
      ['operator'],
    )
  ).actor;
  const curator = (
    await authenticateRequest(
      new Request('http://localhost', { headers: { Authorization: `Bearer ${curToken}` } }),
      repo,
      ['curator'],
    )
  ).actor;

  const sub1 = await service.createOrReviseSubmission(
    actorA,
    {
      facilityId: 'fac_bind_01',
      name: 'Bind Test Lot',
      locality: 'Dharampeth',
      address: 'Road 1, Nagpur',
      latitude: 21.14,
      longitude: 79.06,
      facilityType: 'garage',
      spacesTotal: 60,
      conditions: ['Paid public parking'],
      sourceRevision: 'rev-1',
      evidence: [{ type: 'operator_auth', reference: 'priv-ref-1', publicCitation: 'NMC-1' }],
    },
    'nonce-sub-001',
  );

  const auth1 = await service.decideSubmission(
    curator,
    sub1.submissionId,
    {
      decision: 'approved',
      sourceRight: true,
      operatorAuthorization: true,
      conditionsVerified: true,
      expectedRevision: 1,
      expiresAt: new Date(nowMs + 2 * 3600_000).toISOString(),
    },
    'nonce-cur-001',
  );
  assert.equal(auth1.decision, 'approved');

  // Altered capacity rejected (80 != approved 60; string '60' != 60)
  await assert.rejects(
    () =>
      service.recordAggregateOccupancy(
        actorA,
        {
          facilityId: 'fac_bind_01',
          spacesFree: 25,
          spacesTotal: 80,
          source: 'Gate',
          observedAt: new Date(nowMs).toISOString(),
        },
        'nonce-occ-cap-bad',
      ),
    (e) => e.status === 400 && e.code === 'CAPACITY_MISMATCH',
  );

  // Cross-tenant rejected
  await assert.rejects(
    () =>
      service.recordAggregateOccupancy(
        actorB,
        {
          facilityId: 'fac_bind_01',
          spacesFree: 25,
          spacesTotal: 60,
          source: 'Gate',
          observedAt: new Date(nowMs).toISOString(),
        },
        'nonce-occ-b-bad',
      ),
    (e) => e.status === 403 && e.code === 'CROSS_TENANT_FORBIDDEN',
  );

  // Valid occupancy recorded on rev-1 / auth_1
  const t0Iso = new Date(nowMs).toISOString();
  const obs1 = await service.recordAggregateOccupancy(
    actorA,
    {
      facilityId: 'fac_bind_01',
      spacesFree: 22,
      spacesTotal: 60,
      source: 'Gate',
      observedAt: t0Iso,
    },
    'nonce-occ-001',
  );
  assert.equal(obs1.authId, auth1.authId);
  assert.equal(obs1.spacesTotal, 60);

  // Replay nonce rejected
  await assert.rejects(
    () =>
      service.recordAggregateOccupancy(
        actorA,
        {
          facilityId: 'fac_bind_01',
          spacesFree: 21,
          spacesTotal: 60,
          source: 'Gate',
          observedAt: new Date(nowMs + 1000).toISOString(),
        },
        'nonce-occ-001',
      ),
    (e) => e.status === 409 && e.code === 'REPLAY_DETECTED',
  );

  // Out-of-order / duplicate timestamp rejected
  await assert.rejects(
    () =>
      service.recordAggregateOccupancy(
        actorA,
        {
          facilityId: 'fac_bind_01',
          spacesFree: 20,
          spacesTotal: 60,
          source: 'Gate',
          observedAt: t0Iso,
        },
        'nonce-occ-ooo-001',
      ),
    (e) => e.status === 409 && e.code === 'OUT_OF_ORDER_OBSERVATION',
  );

  // Revise facility to rev-2 with same capacity (60) -> immediately disappears from public store
  nowMs += 60_000;
  const sub2 = await service.createOrReviseSubmission(
    actorA,
    {
      facilityId: 'fac_bind_01',
      name: 'Bind Test Lot Updated',
      locality: 'Dharampeth',
      address: 'Road 1, Nagpur',
      latitude: 21.14,
      longitude: 79.06,
      facilityType: 'garage',
      spacesTotal: 60,
      expectedRevision: 1,
      conditions: ['Paid public parking 24h'],
      sourceRevision: 'rev-2',
      evidence: [{ type: 'operator_auth', reference: 'priv-ref-2', publicCitation: 'NMC-2' }],
    },
    'nonce-sub-002',
  );
  assert.equal(sub2.revisionNumber, 2);
  assert.equal((await service.buildPublicStore()).queryFacilities().items.length, 0);

  // Occupancy write before rev-2 approval rejected
  await assert.rejects(
    () =>
      service.recordAggregateOccupancy(
        actorA,
        {
          facilityId: 'fac_bind_01',
          spacesFree: 19,
          spacesTotal: 60,
          source: 'Gate',
          observedAt: new Date(nowMs).toISOString(),
        },
        'nonce-occ-unapproved-rev2',
      ),
    (e) => e.status === 409 && e.code === 'APPROVAL_REVISION_MISMATCH',
  );

  // Curator approves rev-2 -> old rev-1 occupancy MUST NOT resurrect!
  const auth2 = await service.decideSubmission(
    curator,
    sub2.submissionId,
    {
      decision: 'approved',
      sourceRight: true,
      operatorAuthorization: true,
      conditionsVerified: true,
      expectedRevision: 2,
      expiresAt: new Date(nowMs + 3600_000).toISOString(),
    },
    'nonce-cur-002',
  );
  assert.notEqual(auth2.authId, auth1.authId);

  const afterRev2Public = (await service.buildPublicStore()).getFacility('fac_bind_01');
  assert.ok(afterRev2Public);
  assert.equal(afterRev2Public.availability.state, 'unknown');
  assert.equal(afterRev2Public.availability.spacesFree, null);

  // Record fresh occupancy on rev-2 -> succeeds
  nowMs += 60_000;
  await service.recordAggregateOccupancy(
    actorA,
    {
      facilityId: 'fac_bind_01',
      spacesFree: 40,
      spacesTotal: 60,
      source: 'Gate v2',
      observedAt: new Date(nowMs).toISOString(),
    },
    'nonce-occ-rev2-ok',
  );
  assert.equal((await service.buildPublicStore()).getFacility('fac_bind_01').availability.spacesFree, 40);

  // Advance clock past auth2.expiresAt -> fails closed on write AND read
  nowMs += 2 * 3600_000;
  await assert.rejects(
    () =>
      service.recordAggregateOccupancy(
        actorA,
        {
          facilityId: 'fac_bind_01',
          spacesFree: 39,
          spacesTotal: 60,
          source: 'Gate v2',
          observedAt: new Date(nowMs).toISOString(),
        },
        'nonce-occ-expired',
      ),
    (e) => e.status === 409 && e.code === 'APPROVAL_INACTIVE',
  );
  assert.equal((await service.buildPublicStore()).queryFacilities().items.length, 0);
});

test('P0: production mode disables demo list/detail/assistant and fails closed 503 on unconfigured DB', () => {
  const cwd = resolve(process.cwd());
  const script = `
    import assert from 'node:assert/strict';
    import { GET as healthGet } from './app/api/health/route.js';
    import { GET as facListGet } from './app/api/facilities/route.js';
    import { GET as facDetailGet } from './app/api/facilities/[id]/route.js';
    import { POST as assistantPost } from './app/api/assistant/route.js';
    import { GET as opSubGet, POST as opSubPost } from './app/api/workflow/operator/submissions/route.js';
    import { POST as opOccPost } from './app/api/workflow/operator/occupancy/route.js';
    import { GET as curGet, POST as curPost } from './app/api/workflow/curator/reviews/route.js';

    const hRes = await healthGet();
    assert.equal(hRes.status, 200);
    const h = await hRes.json();
    assert.equal(h.dataMode, 'unpopulated');
    assert.equal(h.demoDisabled, true);
    assert.equal(h.demoUiAllowed, false);
    assert.equal(h.workflowStore.configured, false);
    assert.equal(h.workflowStore.mode, 'unconfigured_fail_closed');

    const lRes = await facListGet(new Request('http://localhost/api/facilities?includeDemo=true'));
    assert.equal(lRes.status, 200);
    const l = await lRes.json();
    assert.equal(l.items.length, 0);
    assert.equal(l.meta.demoIncluded, false);

    const dRes = await facDetailGet(new Request('http://localhost/api/facilities/fac_demo_002'), {
      params: Promise.resolve({ id: 'fac_demo_002' }),
    });
    assert.equal(dRes.status, 404);

    const aRes = await assistantPost(
      new Request('http://localhost/api/assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: 'Where is verified parking?' }),
      }),
    );
    assert.equal(aRes.status, 200);
    const a = await aRes.json();
    assert.equal(a.citations.length, 0);
    assert.equal(a.dataMode, 'unpopulated');

    for (const call of [
      () => opSubGet(new Request('http://localhost/api/workflow/operator/submissions')),
      () => opSubPost(new Request('http://localhost/api/workflow/operator/submissions', { method: 'POST' })),
      () => opOccPost(new Request('http://localhost/api/workflow/operator/occupancy', { method: 'POST' })),
      () => curGet(new Request('http://localhost/api/workflow/curator/reviews')),
      () => curPost(new Request('http://localhost/api/workflow/curator/reviews', { method: 'POST' })),
    ]) {
      const r = await call();
      assert.equal(r.status, 503);
      const b = await r.json();
      assert.equal(b.error.code, 'PRODUCTION_DB_NOT_CONFIGURED');
    }
  `;

  execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      DATABASE_URL: '',
      PARKENEXEUS_SINGLE_INSTANCE_DEV: '',
      CURATOR_SIGNING_SECRET: '',
    },
    stdio: 'pipe',
  });
});

test('P0: repository-factory wires postgres Pool when DATABASE_URL is valid and fails closed when unconfigured/bad', async () => {
  assert.equal(resolveRepositoryMode({ NODE_ENV: 'production' }).mode, 'unconfigured_fail_closed');
  assert.equal(
    createWorkflowRepositoryFromEnv({ NODE_ENV: 'production' }).repo,
    null,
  );
  assert.equal(
    resolveRepositoryMode({ NODE_ENV: 'production', DATABASE_URL: 'not-a-url' }).mode,
    'invalid_database_url',
  );
  assert.equal(
    resolveRepositoryMode({ NODE_ENV: 'production', DATABASE_URL: 'mysql://localhost/db' }).mode,
    'unsupported_database_protocol',
  );
  assert.equal(
    resolveRepositoryMode({ NODE_ENV: 'production', DATABASE_URL: 'postgres://u:p@localhost:5432/parkenexeus' }).mode,
    'postgres',
  );
  const pgBuilt = createWorkflowRepositoryFromEnv({
    NODE_ENV: 'production',
    DATABASE_URL: 'postgres://u:p@127.0.0.1:59999/parkenexeus',
  });
  assert.equal(pgBuilt.status.mode, 'postgres');
  assert.equal(pgBuilt.repo.mode, 'postgres');
  await assert.rejects(() => pgBuilt.repo.ping(), (e) => e.status === 503 && e.code === 'DATABASE_UNAVAILABLE');
  await pgBuilt.repo.close();

  assert.equal(
    resolveRepositoryMode({ NODE_ENV: 'production', PARKENEXEUS_SINGLE_INSTANCE_DEV: 'true' }).configured,
    false,
  );
  assert.equal(
    resolveRepositoryMode({ NODE_ENV: 'production', PARKENEXEUS_SINGLE_INSTANCE_DEV: 'true' }).mode,
    'local_dev_override_forbidden_in_production',
  );
  assert.equal(
    resolveRepositoryMode({ PARKENEXEUS_SINGLE_INSTANCE_DEV: 'true' }).configured,
    true,
  );

  // Even if PARKENEXEUS_SINGLE_INSTANCE_DEV=true is injected with NODE_ENV=production, routes fail closed 503
  execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `import assert from 'node:assert/strict';
       import { GET } from './app/api/workflow/operator/submissions/route.js';
       import { getWorkflowStatus } from './app/api/_lib/workflow.js';
       assert.equal(getWorkflowStatus().mode, 'local_dev_override_forbidden_in_production');
       const r = await GET(new Request('http://localhost/api/workflow/operator/submissions'));
       assert.equal(r.status, 503);`,
    ],
    {
      cwd: resolve(process.cwd()),
      env: {
        ...process.env,
        NODE_ENV: 'production',
        DATABASE_URL: '',
        PARKENEXEUS_SINGLE_INSTANCE_DEV: 'true',
      },
      stdio: 'pipe',
    },
  );
});

test('P0: production routes fail closed 503 DATABASE_UNAVAILABLE without secret leakage when Postgres is unreachable', () => {
  const cwd = resolve(process.cwd());
  const script = `
    import assert from 'node:assert/strict';
    import { GET as healthGet } from './app/api/health/route.js';
    import { GET as facListGet } from './app/api/facilities/route.js';
    import { GET as facDetailGet } from './app/api/facilities/[id]/route.js';
    import { POST as assistantPost } from './app/api/assistant/route.js';
    import { GET as opSubGet, POST as opSubPost } from './app/api/workflow/operator/submissions/route.js';
    import { POST as opOccPost } from './app/api/workflow/operator/occupancy/route.js';
    import { GET as curGet, POST as curPost } from './app/api/workflow/curator/reviews/route.js';
    import { getRepository } from './app/api/_lib/workflow.js';

    try {
      const hRes = await healthGet();
      assert.equal(hRes.status, 503);
      const hText = await hRes.text();
      assert.equal(hText.includes('secret_pg_pw'), false);
      const h = JSON.parse(hText);
      assert.equal(h.status, 'unavailable');
      assert.equal(h.dataMode, 'unavailable');
      assert.equal(h.workflowStore.reachable, false);

      for (const call of [
        () => facListGet(new Request('http://localhost/api/facilities')),
        () => facDetailGet(new Request('http://localhost/api/facilities/fac_demo_002'), {
          params: Promise.resolve({ id: 'fac_demo_002' }),
        }),
        () => assistantPost(new Request('http://localhost/api/assistant', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ question: 'Any parking?' }),
        })),
        () => opSubGet(new Request('http://localhost/api/workflow/operator/submissions', {
          headers: { Authorization: 'Bearer tok_dummy_long_enough_123456' },
        })),
        () => opSubPost(new Request('http://localhost/api/workflow/operator/submissions', {
          method: 'POST',
          headers: { Authorization: 'Bearer tok_dummy_long_enough_123456' },
        })),
        () => opOccPost(new Request('http://localhost/api/workflow/operator/occupancy', {
          method: 'POST',
          headers: { Authorization: 'Bearer tok_dummy_long_enough_123456' },
        })),
        () => curGet(new Request('http://localhost/api/workflow/curator/reviews', {
          headers: { Authorization: 'Bearer tok_dummy_long_enough_123456' },
        })),
        () => curPost(new Request('http://localhost/api/workflow/curator/reviews', {
          method: 'POST',
          headers: { Authorization: 'Bearer tok_dummy_long_enough_123456' },
        })),
      ]) {
        const res = await call();
        assert.equal(res.status, 503);
        const raw = await res.text();
        assert.equal(raw.includes('secret_pg_pw'), false);
        assert.equal(raw.includes('secret_pg_user'), false);
        const parsed = JSON.parse(raw);
        assert.equal(parsed.error.code, 'DATABASE_UNAVAILABLE');
      }
    } finally {
      await getRepository()?.close?.();
    }
  `;

  execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd,
    env: {
      ...process.env,
      NODE_ENV: 'production',
      DATABASE_URL: 'postgres://secret_pg_user:secret_pg_pw@127.0.0.1:59999/parkenexeus',
      PARKENEXEUS_SINGLE_INSTANCE_DEV: '',
      CURATOR_SIGNING_SECRET: '0123456789abcdef0123456789abcdef',
    },
    stdio: 'pipe',
  });
});

test('P0: PostgreSQL migration DDL, RLS, unique constraints, and postgres-repository HMAC/expiry/capacity checks hold', async () => {
  const ddl = readFileSync(resolve(process.cwd(), 'backend/migrations/001_commercial_schema.sql'), 'utf8');
  for (const requiredClause of [
    'CREATE TABLE IF NOT EXISTS facility_registry',
    'FORCE ROW LEVEL SECURITY',
    'idx_unique_active_approval',
    'prevent_audit_mutation()',
    'trg_audit_log_immutable',
    'parkenexeus_public_ro NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS NOREPLICATION',
    'parkenexeus_auth_ro NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS NOREPLICATION',
    'parkenexeus_verifier_ro NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS NOREPLICATION',
    'parkenexeus_operator_rw NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS NOREPLICATION',
    'parkenexeus_curator_rw NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS NOREPLICATION',
    'resolve_user_by_token_hash',
    'get_active_signed_verifications',
    'append_audit_event',
    "current_user = 'parkenexeus_operator_rw'",
    "current_user = 'parkenexeus_curator_rw'",
    'spaces_free <= spaces_total',
    'UNIQUE (facility_id, auth_id, observed_at)',
    'CREATE TABLE IF NOT EXISTS request_nonces',
    'CREATE OR REPLACE VIEW public_verified_facilities',
  ]) {
    assert.ok(ddl.includes(requiredClause), `Missing SQL clause: ${requiredClause}`);
  }
  assert.equal(ddl.includes("current_setting('app.current_role'"), false);

  const secret = 'test_pg_signing_secret_0123456789';
  const nowMs = Date.parse('2026-12-23T10:10:00.000Z');
  const facRecord = {
    id: 'fac_pg_1',
    name: 'PG Lot',
    displayName: 'PG Lot',
    locality: 'Sitabuldi',
    address: 'Plot 1',
    latitude: 21.145,
    longitude: 79.082,
    facilityType: 'garage',
    operator: { name: 'Org A', authorizationVerified: false },
    conditions: ['Paid'],
    availability: { state: 'unknown', spacesFree: null, spacesTotal: 50, source: null, observedAt: null },
    sourceRevision: 'rev-1',
    source: { id: 'org_org_a', name: 'Org A Portal', url: '', license: 'Op-Auth', attribution: 'Org A', retrievedAt: '2026-12-23T09:00:00.000Z' },
    isDemo: false,
  };
  const flags = { sourceRight: true, operatorAuthorization: true, conditionsVerified: true };
  const digest = computeApprovedRecordDigest(facRecord, flags);
  const baseAuth = {
    authId: 'auth_pg_1',
    facilityId: 'fac_pg_1',
    orgId: 'org_a',
    sourceId: 'org_org_a',
    sourceRevision: 'rev-1',
    revisionNumber: 1,
    approvedDigest: digest,
    decision: 'approved',
    ...flags,
    public_evidence: [{ type: 'operator_auth', reference: 'doc-1' }],
    verifiedAt: '2026-12-23T09:30:00.000Z',
    reviewedBy: 'usr_cur_1',
  };
  const validSig = signAuthorizationDecision(baseAuth, secret);

  const queries = [];
  let rowState = {
    facility_id: 'fac_pg_1',
    org_id: 'org_a',
    auth_id: 'auth_pg_1',
    source_id: 'org_org_a',
    source_revision: 'rev-1',
    revision_number: 1,
    approved_digest: digest,
    decision: 'approved',
    source_right: true,
    operator_authorization: true,
    conditions_verified: true,
    public_evidence: baseAuth.public_evidence,
    verified_at: baseAuth.verifiedAt,
    reviewed_by: baseAuth.reviewedBy,
    expires_at: '2026-12-23T12:00:00.000Z',
    revoked_at: null,
    revoked_by: null,
    signature: validSig,
    approved_capacity: 50,
    latest_observed_at: '2026-12-23T10:00:00.000Z',
  };
  const usedNonces = new Set();

  const mockPool = {
    async connect() {
      return {
        async query(sql, params = []) {
          queries.push(sql);
          if (sql.includes('FROM pg_roles')) {
            return {
              rows: [{ is_super: false, has_bypassrls: false, inherits_roles: false, owns_tables: false }],
              rowCount: 1,
            };
          }
          if (sql.includes('INSERT INTO request_nonces')) {
            const key = `${params[0]}:${params[1]}`;
            if (usedNonces.has(key)) return { rowCount: 0, rows: [] };
            usedNonces.add(key);
            return { rowCount: 1, rows: [{ nonce: params[1] }] };
          }
          if (sql.includes('FROM facility_registry r')) {
            return {
              rows: [
                {
                  facility_id: 'fac_pg_1',
                  org_id: 'org_a',
                  source_revision: 'rev-1',
                  revision_number: 1,
                  status: 'approved',
                  approved_capacity: 50,
                  record_json: facRecord,
                },
              ],
            };
          }
          if (sql.includes('FROM curator_authorizations')) {
            return { rows: [rowState] };
          }
          if (sql.includes('FROM occupancy_observations')) {
            return { rows: [{ observed_at: rowState.latest_observed_at }] };
          }
          if (sql.includes('FROM audit_log')) {
            return { rows: [] };
          }
          return { rows: [{ ok: 1 }], rowCount: 1 };
        },
        release() {},
      };
    },
  };

  const pgRepo = createPostgresRepository({ pool: mockPool, now: () => nowMs });
  assert.equal((await pgRepo.ping()).ok, true);
  assert.ok(queries.includes('BEGIN ISOLATION LEVEL SERIALIZABLE'));

  // Missing signingSecret fails closed 503
  await assert.rejects(
    () =>
      pgRepo.recordOccupancyTx({
        actor: { userId: 'usr_a', orgId: 'org_a', role: 'operator' },
        nonce: 'pg-nonce-nosig',
        facilityId: 'fac_pg_1',
        spacesFree: 10,
        spacesTotal: 50,
        feedSource: 'Loop',
        observedAt: '2026-12-23T10:05:00.000Z',
        signingSecret: null,
      }),
    (e) => e.status === 503 && e.code === 'SIGNING_NOT_CONFIGURED',
  );

  // Altered capacity fails 400 + ROLLBACK
  await assert.rejects(
    () =>
      pgRepo.recordOccupancyTx({
        actor: { userId: 'usr_a', orgId: 'org_a', role: 'operator' },
        nonce: 'pg-nonce-001',
        obsId: 'obs_1',
        facilityId: 'fac_pg_1',
        spacesFree: 10,
        spacesTotal: 99,
        feedSource: 'Loop',
        observedAt: '2026-12-23T10:05:00.000Z',
        signingSecret: secret,
      }),
    (e) => e.status === 400 && e.code === 'CAPACITY_MISMATCH',
  );
  assert.ok(queries.includes('ROLLBACK'));

  // Tampered HMAC signature inside DB row fails 409 INVALID_APPROVAL_SIGNATURE
  const origSig = rowState.signature;
  rowState.signature = 'f'.repeat(64);
  await assert.rejects(
    () =>
      pgRepo.recordOccupancyTx({
        actor: { userId: 'usr_a', orgId: 'org_a', role: 'operator' },
        nonce: 'pg-nonce-badsig',
        obsId: 'obs_badsig',
        facilityId: 'fac_pg_1',
        spacesFree: 10,
        spacesTotal: 50,
        feedSource: 'Loop',
        observedAt: '2026-12-23T10:05:00.000Z',
        signingSecret: secret,
      }),
    (e) => e.status === 409 && e.code === 'INVALID_APPROVAL_SIGNATURE',
  );
  rowState.signature = origSig;

  // Expired approval inside DB fails 409 APPROVAL_INACTIVE
  const origExp = rowState.expires_at;
  rowState.expires_at = '2026-12-23T10:00:00.000Z';
  await assert.rejects(
    () =>
      pgRepo.recordOccupancyTx({
        actor: { userId: 'usr_a', orgId: 'org_a', role: 'operator' },
        nonce: 'pg-nonce-exp',
        obsId: 'obs_exp',
        facilityId: 'fac_pg_1',
        spacesFree: 10,
        spacesTotal: 50,
        feedSource: 'Loop',
        observedAt: '2026-12-23T10:05:00.000Z',
        signingSecret: secret,
      }),
    (e) => e.status === 409 && e.code === 'APPROVAL_INACTIVE',
  );
  rowState.expires_at = origExp;

  // Cross-tenant fails 403
  await assert.rejects(
    () =>
      pgRepo.recordOccupancyTx({
        actor: { userId: 'usr_b', orgId: 'org_b', role: 'operator' },
        nonce: 'pg-nonce-002',
        obsId: 'obs_2',
        facilityId: 'fac_pg_1',
        spacesFree: 10,
        spacesTotal: 50,
        feedSource: 'Loop',
        observedAt: '2026-12-23T10:05:00.000Z',
        signingSecret: secret,
      }),
    (e) => e.status === 403 && e.code === 'CROSS_TENANT_FORBIDDEN',
  );

  // Out-of-order fails 409
  await assert.rejects(
    () =>
      pgRepo.recordOccupancyTx({
        actor: { userId: 'usr_a', orgId: 'org_a', role: 'operator' },
        nonce: 'pg-nonce-003',
        obsId: 'obs_3',
        facilityId: 'fac_pg_1',
        spacesFree: 10,
        spacesTotal: 50,
        feedSource: 'Loop',
        observedAt: '2026-12-23T09:59:00.000Z',
        signingSecret: secret,
      }),
    (e) => e.status === 409 && e.code === 'OUT_OF_ORDER_OBSERVATION',
  );

  // Valid transaction commits
  const inserted = await pgRepo.recordOccupancyTx({
    actor: { userId: 'usr_a', orgId: 'org_a', role: 'operator' },
    nonce: 'pg-nonce-004',
    obsId: 'obs_4',
    facilityId: 'fac_pg_1',
    spacesFree: 10,
    spacesTotal: 50,
    feedSource: 'Loop',
    observedAt: '2026-12-23T10:08:00.000Z',
    signingSecret: secret,
  });
  assert.equal(inserted.spacesTotal, 50);
  assert.ok(queries.includes('COMMIT'));
});

test('P0: concurrent transactions reject optimistic revision conflict and nonce replay in file & pg adapters', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'parkenexeus-p0-race-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbFile = join(dir, 'race.json');
  const { repo, opAToken } = createSeededTestRepo(dbFile);

  const signingSecret = randomBytes(32).toString('hex');
  const svc = createWorkflowService({ repo, getSigningSecret: () => signingSecret });
  const actor = (
    await authenticateRequest(
      new Request('http://localhost', { headers: { Authorization: `Bearer ${opAToken}` } }),
      repo,
      ['operator'],
    )
  ).actor;

  const basePayload = {
    facilityId: 'fac_race_01',
    name: 'Race Lot',
    locality: 'Sitabuldi',
    address: 'Plot 7',
    latitude: 21.145,
    longitude: 79.082,
    facilityType: 'surface',
    spacesTotal: 40,
    sourceRevision: 'rev-1',
    evidence: [{ type: 'operator_auth', reference: 'doc-race', publicCitation: 'cite-race' }],
  };

  await svc.createOrReviseSubmission(actor, basePayload, 'race-init');

  // Simultaneous conflicting revisions on expectedRevision=1
  const results = await Promise.allSettled([
    svc.createOrReviseSubmission(
      actor,
      { ...basePayload, sourceRevision: 'rev-2a', expectedRevision: 1 },
      'race-a-1234',
    ),
    svc.createOrReviseSubmission(
      actor,
      { ...basePayload, sourceRevision: 'rev-2b', expectedRevision: 1 },
      'race-b-1234',
    ),
  ]);

  const fulfilled = results.filter((r) => r.status === 'fulfilled');
  const rejected = results.filter((r) => r.status === 'rejected');
  assert.equal(fulfilled.length, 1);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].reason.status, 409);

  // Two independent mock PG connections racing on same nonce under FOR UPDATE / UNIQUE constraint
  const raceSecret = 'test_pg_race_secret_0123456789ab';
  const raceNowMs = Date.parse('2026-12-23T11:02:00.000Z');
  const raceRecord = {
    id: 'fac_pg_race',
    name: 'PG Race Lot',
    displayName: 'PG Race Lot',
    locality: 'Sitabuldi',
    address: 'Plot 2',
    latitude: 21.145,
    longitude: 79.082,
    facilityType: 'surface',
    operator: { name: 'Org A', authorizationVerified: false },
    conditions: ['Public'],
    availability: { state: 'unknown', spacesFree: null, spacesTotal: 50, source: null, observedAt: null },
    sourceRevision: 'rev-1',
    source: { id: 'org_org_a', name: 'Org A Portal', url: '', license: 'Op-Auth', attribution: 'Org A', retrievedAt: '2026-12-23T09:00:00.000Z' },
    isDemo: false,
  };
  const raceFlags = { sourceRight: true, operatorAuthorization: true, conditionsVerified: true };
  const raceDigest = computeApprovedRecordDigest(raceRecord, raceFlags);
  const raceAuthBase = {
    authId: 'auth_pg_race',
    facilityId: 'fac_pg_race',
    orgId: 'org_a',
    sourceId: 'org_org_a',
    sourceRevision: 'rev-1',
    revisionNumber: 1,
    approvedDigest: raceDigest,
    decision: 'approved',
    ...raceFlags,
    public_evidence: [{ type: 'operator_auth', reference: 'doc-race' }],
    verifiedAt: '2026-12-23T10:30:00.000Z',
    reviewedBy: 'usr_cur_1',
  };
  const raceSig = signAuthorizationDecision(raceAuthBase, raceSecret);

  let lockBusy = false;
  const nonces = new Set();
  const observations = [];
  const concurrentPool = {
    async connect() {
      let inTx = false;
      const pendingNonces = [];
      const pendingObs = [];
      return {
        async query(sql, params = []) {
          if (sql.includes('FROM pg_roles')) {
            return {
              rows: [{ is_super: false, has_bypassrls: false, inherits_roles: false, owns_tables: false }],
              rowCount: 1,
            };
          }
          if (sql.startsWith('BEGIN')) {
            while (lockBusy) await new Promise((r) => setTimeout(r, 2));
            lockBusy = true;
            inTx = true;
            return { rows: [] };
          }
          if (sql === 'COMMIT') {
            for (const k of pendingNonces) nonces.add(k);
            for (const o of pendingObs) observations.push(o);
            if (inTx) {
              lockBusy = false;
              inTx = false;
            }
            return { rows: [] };
          }
          if (sql === 'ROLLBACK') {
            pendingNonces.length = 0;
            pendingObs.length = 0;
            if (inTx) {
              lockBusy = false;
              inTx = false;
            }
            return { rows: [] };
          }
          if (sql.includes('INSERT INTO request_nonces')) {
            const key = `${params[0]}:${params[1]}`;
            if (nonces.has(key) || pendingNonces.includes(key)) return { rowCount: 0, rows: [] };
            pendingNonces.push(key);
            return { rowCount: 1, rows: [{ nonce: params[1] }] };
          }
          if (sql.includes('FROM facility_registry r')) {
            return {
              rows: [
                {
                  facility_id: 'fac_pg_race',
                  org_id: 'org_a',
                  source_revision: 'rev-1',
                  revision_number: 1,
                  status: 'approved',
                  approved_capacity: 50,
                  record_json: raceRecord,
                },
              ],
            };
          }
          if (sql.includes('FROM curator_authorizations')) {
            return {
              rows: [
                {
                  facility_id: 'fac_pg_race',
                  org_id: 'org_a',
                  auth_id: 'auth_pg_race',
                  source_id: 'org_org_a',
                  source_revision: 'rev-1',
                  revision_number: 1,
                  approved_digest: raceDigest,
                  decision: 'approved',
                  source_right: true,
                  operator_authorization: true,
                  conditions_verified: true,
                  public_evidence: raceAuthBase.public_evidence,
                  verified_at: raceAuthBase.verifiedAt,
                  reviewed_by: raceAuthBase.reviewedBy,
                  expires_at: null,
                  revoked_at: null,
                  revoked_by: null,
                  signature: raceSig,
                  approved_capacity: 50,
                },
              ],
            };
          }
          if (sql.includes('FROM occupancy_observations')) {
            const last = [...observations, ...pendingObs].at(-1);
            return { rows: last ? [{ observed_at: last.observedAt }] : [] };
          }
          if (sql.includes('INSERT INTO occupancy_observations')) {
            pendingObs.push({ observedAt: params[10] });
            return { rowCount: 1, rows: [] };
          }
          if (sql.includes('FROM audit_log')) {
            return { rows: [] };
          }
          return { rows: [{ ok: 1 }], rowCount: 1 };
        },
        release() {
          if (inTx) {
            lockBusy = false;
            inTx = false;
          }
        },
      };
    },
  };

  const pgRepo = createPostgresRepository({ pool: concurrentPool, now: () => raceNowMs });
  const pgArgs = {
    actor: { userId: 'usr_a', orgId: 'org_a', role: 'operator' },
    nonce: 'same-concurrent-nonce',
    obsId: 'obs_race_1',
    facilityId: 'fac_pg_race',
    spacesFree: 15,
    spacesTotal: 50,
    feedSource: 'Loop',
    observedAt: '2026-12-23T11:00:00.000Z',
    signingSecret: raceSecret,
  };

  const pgRace = await Promise.allSettled([
    pgRepo.recordOccupancyTx(pgArgs),
    pgRepo.recordOccupancyTx({ ...pgArgs, obsId: 'obs_race_2' }),
  ]);
  assert.equal(pgRace.filter((r) => r.status === 'fulfilled').length, 1);
  assert.equal(pgRace.filter((r) => r.status === 'rejected').length, 1);
  assert.equal(observations.length, 1);
});

test('P0: postgres-repository fails closed for superuser, BYPASSRLS, table owner, unknown SQL role, and unsafe test DB aliases', async () => {
  for (const badPriv of [
    { is_super: true, has_bypassrls: false, inherits_roles: false, owns_tables: false },
    { is_super: false, has_bypassrls: true, inherits_roles: false, owns_tables: false },
    { is_super: false, has_bypassrls: false, inherits_roles: false, owns_tables: true },
    { is_super: false, has_bypassrls: false, inherits_roles: true, owns_tables: false },
  ]) {
    const repo = createPostgresRepository({
      pool: {
        async connect() {
          return {
            async query(sql) {
              if (sql.includes('FROM pg_roles')) return { rows: [badPriv], rowCount: 1 };
              return { rows: [], rowCount: 0 };
            },
            release() {},
          };
        },
      },
    });
    await assert.rejects(
      () => repo.ping(),
      (e) => e.status === 503 && e.code === 'DATABASE_PRIVILEGE_VIOLATION',
    );
  }

  const normalRepo = createPostgresRepository({
    pool: {
      async connect() {
        return {
          async query() {
            return { rows: [], rowCount: 0 };
          },
          release() {},
        };
      },
    },
  });
  await assert.rejects(
    () => normalRepo.withSessionTx({ role: 'superuser_spoof' }, async () => {}),
    (e) => e.status === 403 && e.code === 'UNAUTHORIZED_SQL_ROLE',
  );

  // Disposable test DB guard checks (including loopback & DNS alias matching against DATABASE_URL)
  await assert.rejects(
    () =>
      assertSafeDisposableTestTarget({
        adminUrl: 'postgresql://admin:pw@localhost:5432/parkenexeus',
        prodUrl: 'postgresql://app:pw@127.0.0.1:5432/parkenexeus',
        disposableDbName: 'parkenexeus_ephem_12345678',
      }),
    /same PostgreSQL server/,
  );

  await assert.rejects(
    () =>
      assertSafeDisposableTestTarget({
        adminUrl: 'postgresql://admin:pw@db-alias.internal:5432/prod_db',
        prodUrl: 'postgresql://app:pw@10.20.30.40:5432/prod_db',
        disposableDbName: 'parkenexeus_ephem_12345678',
        lookupFn: async () => [{ address: '10.20.30.40', family: 4 }],
      }),
    /same PostgreSQL server/,
  );

  await assert.rejects(
    () =>
      assertSafeDisposableTestTarget({
        adminUrl: 'postgresql://same_user:pw@127.0.0.1:5432/postgres',
        runtimeUrl: 'postgresql://same_user:pw2@127.0.0.1:5432/postgres',
        disposableDbName: 'parkenexeus_ephem_12345678',
      }),
    /runtime test role must differ/,
  );

  await assert.rejects(
    () =>
      assertSafeDisposableTestTarget({
        adminUrl: 'postgresql://admin:pw@127.0.0.1:5432/postgres',
        disposableDbName: 'parkenexeus',
      }),
    /Disposable database name/,
  );

  const safe = await assertSafeDisposableTestTarget({
    adminUrl: 'postgresql://admin_user:pw@127.0.0.1:5433/postgres',
    runtimeUrl: 'postgresql://runtime_user:pw@127.0.0.1:5433/postgres',
    prodUrl: 'postgresql://prod_user:pw@127.0.0.1:5432/parkenexeus',
    disposableDbName: 'parkenexeus_ephem_abcd1234',
  });
  assert.equal(safe.disposableDbName, 'parkenexeus_ephem_abcd1234');
});
