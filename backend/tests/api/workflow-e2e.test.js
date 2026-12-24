import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

import { authenticateRequest } from '../../src/auth.js';
import { createEmptyRepositoryState, createRepository, hashToken } from '../../src/repository.js';
import { createWorkflowService } from '../../src/workflow-service.js';
import { rankParkingOptions } from '../../src/recommendations.js';
import { answerGroundedQuery } from '../../src/assistant.js';

function seedIsolatedTestRepo(dbFile) {
  const opAToken = `tok_op_a_${randomBytes(12).toString('hex')}`;
  const opBToken = `tok_op_b_${randomBytes(12).toString('hex')}`;
  const curatorToken = `tok_cur_${randomBytes(12).toString('hex')}`;

  const initial = createEmptyRepositoryState();
  initial.organizations = [
    { orgId: 'org_a', name: 'Nagpur Operator A [TEST]', kind: 'operator', status: 'active' },
    { orgId: 'org_b', name: 'Nagpur Operator B [TEST]', kind: 'operator', status: 'active' },
    { orgId: 'org_curator', name: 'Independent Curators', kind: 'curator', status: 'active' },
  ];
  initial.users = [
    {
      userId: 'usr_op_a',
      orgId: 'org_a',
      role: 'operator',
      displayName: 'Operator A',
      tokenSha256: hashToken(opAToken),
      status: 'active',
    },
    {
      userId: 'usr_op_b',
      orgId: 'org_b',
      role: 'operator',
      displayName: 'Operator B',
      tokenSha256: hashToken(opBToken),
      status: 'active',
    },
    {
      userId: 'usr_curator_1',
      orgId: 'org_curator',
      role: 'curator',
      displayName: 'Curator 1',
      tokenSha256: hashToken(curatorToken),
      status: 'active',
    },
  ];
  const repo = createRepository({ dbFile, initialState: initial });
  // Persist initial seed atomically
  repo.runTransaction(() => {});
  return { repo, opAToken, opBToken, curatorToken };
}

test('end-to-end commercial onboarding, isolation, signing, occupancy, recommendation, and revocation', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'parkenexeus-e2e-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const dbFile = join(dir, 'workflow.test.json');

  const { repo, opAToken, opBToken, curatorToken } = seedIsolatedTestRepo(dbFile);
  let nowMs = Date.parse('2026-12-23T14:00:00.000Z');
  let signingSecret = null; // Initially missing!

  const service = createWorkflowService({
    repo,
    getSigningSecret: () => signingSecret,
    now: () => nowMs,
  });

  // 1. Auth & caller role spoof checks
  assert.equal((await authenticateRequest(new Request('http://localhost'), repo, ['operator'])).status, 401);
  const authOpA = await authenticateRequest(
    new Request('http://localhost', { headers: { Authorization: `Bearer ${opAToken}` } }),
    repo,
    ['operator'],
  );
  assert.equal(authOpA.ok, true);
  assert.equal(
    (
      await authenticateRequest(
        new Request('http://localhost', { headers: { Authorization: `Bearer ${opAToken}` } }),
        repo,
        ['curator'],
      )
    ).status,
    403,
  );
  const authOpB = await authenticateRequest(
    new Request('http://localhost', { headers: { Authorization: `Bearer ${opBToken}` } }),
    repo,
    ['operator'],
  );
  const authCurator = await authenticateRequest(
    new Request('http://localhost', { headers: { Authorization: `Bearer ${curatorToken}` } }),
    repo,
    ['curator'],
  );

  // 2. Cross-tenant body spoof rejected
  await assert.rejects(
    () =>
      service.createOrReviseSubmission(
        authOpA.actor,
        {
          orgId: 'org_b',
          facilityId: 'fac_spoof',
          name: 'Spoof Lot',
          locality: 'Nagpur',
          address: 'Zero Mile',
          latitude: 21.1498,
          longitude: 79.0806,
          sourceRevision: 'rev-1',
          evidence: [{ type: 'permit', reference: 'secret-1' }],
        },
        'nonce-spoof-001',
      ),
    (err) => err.status === 403 && err.code === 'CROSS_TENANT_FORBIDDEN',
  );

  // 3. Operator A submits a facility (pending_review) with private evidence
  const sub = await service.createOrReviseSubmission(
    authOpA.actor,
    {
      facilityId: 'fac_ngp_sitabuldi',
      name: 'Sitabuldi Verified Garage [TEST]',
      locality: 'Sitabuldi, Nagpur',
      address: 'Central Bazaar Road',
      latitude: 21.1445,
      longitude: 79.0821,
      facilityType: 'garage',
      spacesTotal: 80,
      pricing: { verified: true, hourlyInr: 20 },
      conditions: ['08:00-22:00 municipal tariff'],
      sourceRevision: 'rev-1',
      evidence: [{ type: 'operator_auth', reference: 'private-nmc-agreement-991.pdf' }],
    },
    'nonce-submit-001',
  );
  assert.equal(sub.status, 'pending_review');

  // Replay of same nonce fails closed
  await assert.rejects(
    () =>
      service.createOrReviseSubmission(
        authOpA.actor,
        {
          facilityId: 'fac_ngp_sitabuldi_dup',
          name: 'Dup',
          locality: 'Nagpur',
          address: 'Road',
          latitude: 21.14,
          longitude: 79.08,
          sourceRevision: 'rev-1',
          evidence: [{ type: 'permit', reference: 'ref' }],
        },
        'nonce-submit-001',
      ),
    (err) => err.status === 409 && err.code === 'REPLAY_DETECTED',
  );

  // Operator B cannot see Org A's pending submission or revise it
  assert.equal((await service.listOrgSubmissions(authOpB.actor)).submissions.length, 0);
  await assert.rejects(
    () =>
      service.createOrReviseSubmission(
        authOpB.actor,
        {
          facilityId: 'fac_ngp_sitabuldi',
          name: 'Hijack Attempt',
          locality: 'Nagpur',
          address: 'Road',
          latitude: 21.14,
          longitude: 79.08,
          sourceRevision: 'rev-2',
          evidence: [{ type: 'permit', reference: 'ref' }],
        },
        'nonce-hijack-001',
      ),
    (err) => err.status === 403 && err.code === 'CROSS_TENANT_FORBIDDEN',
  );

  // Public store must NOT expose pending_review submission
  assert.equal((await service.buildPublicStore()).queryFacilities().items.length, 0);

  // 4. Without CURATOR_SIGNING_SECRET, curator approval fails closed (503)
  await assert.rejects(
    () =>
      service.decideSubmission(
        authCurator.actor,
        sub.submissionId,
        {
          decision: 'approved',
          sourceRight: true,
          operatorAuthorization: true,
          conditionsVerified: true,
          expectedRevision: 1,
        },
        'nonce-cur-fail-001',
      ),
    (err) => err.status === 503 && err.code === 'SIGNING_NOT_CONFIGURED',
  );

  // Set ephemeral test signing secret; race with stale expectedRevision fails 409
  signingSecret = randomBytes(32).toString('hex');
  await assert.rejects(
    () =>
      service.decideSubmission(
        authCurator.actor,
        sub.submissionId,
        {
          decision: 'approved',
          sourceRight: true,
          operatorAuthorization: true,
          conditionsVerified: true,
          expectedRevision: 99,
        },
        'nonce-cur-race-001',
      ),
    (err) => err.status === 409 && err.code === 'CONFLICT',
  );

  // Curator approves and signs
  const approval = await service.decideSubmission(
    authCurator.actor,
    sub.submissionId,
    {
      decision: 'approved',
      sourceRight: true,
      operatorAuthorization: true,
      conditionsVerified: true,
      expectedRevision: 1,
      reason: 'Verified permit',
    },
    'nonce-cur-ok-001',
  );
  assert.equal(approval.decision, 'approved');

  // 5. Public store now exposes the verified facility WITHOUT private evidence or curator ID
  let pubStore = await service.buildPublicStore();
  let pubList = pubStore.queryFacilities().items;
  assert.equal(pubList.length, 1);
  const serialized = JSON.stringify(pubList[0]);
  assert.equal(serialized.includes('private-nmc-agreement-991'), false);
  assert.equal(serialized.includes('usr_curator_1'), false);
  assert.ok(pubList[0].verification.evidence[0].reference.startsWith('ev_'));

  // 6. Operator A publishes aggregate occupancy = 0 (zero preserved vs unknown!), cross-tenant occupancy rejected
  await assert.rejects(
    () =>
      service.recordAggregateOccupancy(
        authOpB.actor,
        {
          facilityId: 'fac_ngp_sitabuldi',
          spacesFree: 10,
          spacesTotal: 80,
          source: 'Fake Counter',
          observedAt: new Date(nowMs).toISOString(),
        },
        'nonce-occ-b-001',
      ),
    (err) => err.status === 403 && err.code === 'CROSS_TENANT_FORBIDDEN',
  );

  await service.recordAggregateOccupancy(
    authOpA.actor,
    {
      facilityId: 'fac_ngp_sitabuldi',
      spacesFree: 0,
      spacesTotal: 80,
      source: 'Sitabuldi Gate Loop',
      observedAt: new Date(nowMs).toISOString(),
    },
    'nonce-occ-a-001',
  );

  // Reload repository from disk to prove durability across restarts
  const reloadedRepo = createRepository({ dbFile });
  const reloadedService = createWorkflowService({
    repo: reloadedRepo,
    getSigningSecret: () => signingSecret,
    now: () => nowMs,
  });
  pubStore = await reloadedService.buildPublicStore();
  const res = pubStore.queryFacilities({
    refPoint: { latitude: 21.1498, longitude: 79.0806 },
  });
  assert.equal(res.items[0].availability.state, 'known');
  assert.equal(res.items[0].availability.spacesFree, 0);

  // Explainable recommendation & grounded assistant cite verified record & hourlyInr: 20, forecast withheld
  const ranked = rankParkingOptions(res.items);
  assert.equal(ranked[0].observed.spacesFree, 0);
  assert.equal(ranked[0].observed.hourlyInr, 20);
  assert.equal(ranked[0].forecast, null);
  assert.ok(ranked[0].reasons.some((r) => r.includes('₹20/hr')));

  const chat = answerGroundedQuery('Where can I park near Sitabuldi?', pubStore);
  assert.equal(chat.ok, true);
  assert.equal(chat.forecastStatus, 'withheld');
  assert.equal(chat.citations[0].id, 'fac_ngp_sitabuldi');

  // 7. Read-time expiry fails closed to stale after 35 minutes
  nowMs += 35 * 60 * 1000;
  const staleDetail = (await reloadedService.buildPublicStore()).getFacility('fac_ngp_sitabuldi');
  assert.equal(staleDetail.availability.state, 'stale');
  assert.equal(staleDetail.availability.spacesFree, null);

  // 8. Curator revokes -> immediately disappears from public store
  await reloadedService.decideSubmission(
    authCurator.actor,
    sub.submissionId,
    { decision: 'revoked', expectedRevision: 1, reason: 'Permit suspended' },
    'nonce-cur-revoke-001',
  );
  const afterRevokeStore = await reloadedService.buildPublicStore();
  assert.equal(afterRevokeStore.queryFacilities().items.length, 0);
  assert.equal(afterRevokeStore.getFacility('fac_ngp_sitabuldi'), null);
});

// Route integration fixtures run inside node --test's isolated test child.
// Never connect to an inherited deployment database/file when testing auth.
process.env.NODE_ENV = 'test';
for (const name of [
  'DATABASE_URL', 'PARKENEXEUS_WORKFLOW_DB', 'PARKENEXEUS_SINGLE_INSTANCE_DEV',
  'CURATOR_SIGNING_SECRET',
]) delete process.env[name];

const {
  GET: getOperatorSubmissions,
  POST: postOperatorSubmission,
} = await import('../../../app/api/workflow/operator/submissions/route.js');
const { POST: postOperatorOccupancy } = await import('../../../app/api/workflow/operator/occupancy/route.js');
const {
  GET: getCuratorReviews,
  POST: postCuratorReview,
} = await import('../../../app/api/workflow/curator/reviews/route.js');
const { GET: getPublicFacilitiesRoute } = await import('../../../app/api/facilities/route.js');

test('Next.js workflow route handlers fail closed on unauthenticated requests and preserve empty default discovery', async () => {
  for (const handler of [
    () => getOperatorSubmissions(new Request('http://localhost/api/workflow/operator/submissions')),
    () =>
      postOperatorSubmission(
        new Request('http://localhost/api/workflow/operator/submissions', { method: 'POST' }),
      ),
    () =>
      postOperatorOccupancy(
        new Request('http://localhost/api/workflow/operator/occupancy', { method: 'POST' }),
      ),
    () => getCuratorReviews(new Request('http://localhost/api/workflow/curator/reviews')),
    () =>
      postCuratorReview(
        new Request('http://localhost/api/workflow/curator/reviews', { method: 'POST' }),
      ),
  ]) {
    const res = await handler();
    assert.equal(res.status, 401);
    const body = await res.json();
    assert.equal(body.error.code, 'UNAUTHORIZED');
  }

  const recRes = await getPublicFacilitiesRoute(
    new Request('http://localhost/api/facilities?recommend=true'),
  );
  assert.equal(recRes.status, 200);
  const recBody = await recRes.json();
  assert.deepEqual(recBody.items, []);
  assert.deepEqual(recBody.recommendations, []);
});
