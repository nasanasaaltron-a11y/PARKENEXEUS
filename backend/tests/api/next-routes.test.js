import test from 'node:test';
import assert from 'node:assert/strict';

import { execFileSync } from 'node:child_process';

// node --test isolates this file in its own child process. Vercel injects
// NODE_ENV=production and may expose a real DATABASE_URL during its build;
// these route fixtures must never import modules with that configuration.
process.env.NODE_ENV = 'test';
for (const name of [
  'DATABASE_URL', 'PARKENEXEUS_WORKFLOW_DB', 'PARKENEXEUS_SINGLE_INSTANCE_DEV',
  'CURATOR_SIGNING_SECRET', 'PARKENEXEUS_EVIDENCE_STORAGE_DRIVER',
  'PARKENEXEUS_EVIDENCE_STORAGE_ROOT', 'PARKENEXEUS_EVIDENCE_STORAGE_LOCAL_ONLY',
  'PARKENEXEUS_DEPLOYMENT_TARGET',
]) delete process.env[name];

const { GET: getHealth } = await import('../../../app/api/health/route.js');
const { GET: getFacilities } = await import('../../../app/api/facilities/route.js');
const { GET: getFacilityById } = await import('../../../app/api/facilities/[id]/route.js');
const {
  GET: getIncidents,
  POST: postIncidents,
} = await import('../../../app/api/workflow/incidents/route.js');
const { GET: getIncidentById } = await import('../../../app/api/workflow/incidents/[reportId]/route.js');
const occupancyRoute = await import('../../../app/api/workflow/operator/occupancy/route.js');
const { GET: getIncidentPhoto } = await import('../../../app/api/workflow/incidents/[reportId]/photos/[photoId]/route.js');
const { GET: getCuratorIncidents } = await import('../../../app/api/workflow/curator/incidents/route.js');
const { GET: getIncidentClusters } = await import('../../../app/api/workflow/curator/incidents/clusters/route.js');
const { POST: postIncidentReview } = await import('../../../app/api/workflow/curator/incidents/[reportId]/review/route.js');
const { POST: postIncidentRedactions } = await import('../../../app/api/workflow/curator/incidents/[reportId]/redactions/route.js');
const { POST: postIncidentExport } = await import('../../../app/api/workflow/curator/incidents/[reportId]/export/route.js');

test('operator occupancy GET fails closed unauthenticated and exposes only GET/POST', async () => {
  const res = await occupancyRoute.GET(
    new Request('http://localhost/api/workflow/operator/occupancy'),
  );
  assert.equal(res.status, 401);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  const body = await res.json();
  assert.equal(body.error.code, 'UNAUTHORIZED');
  assert.equal(body.forecast, undefined);

  assert.equal(typeof occupancyRoute.GET, 'function');
  assert.equal(typeof occupancyRoute.POST, 'function');
  for (const method of ['PUT', 'PATCH', 'DELETE']) {
    assert.equal(occupancyRoute[method], undefined);
  }
});

function incidentRequest(path, { method = 'GET', body = null, headers = {} } = {}) {
  return new Request(`http://localhost${path}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...headers,
    },
    ...(body ? { body } : {}),
  });
}

const reportParams = { params: Promise.resolve({ reportId: 'inc_test_1' }) };
const photoParams = {
  params: Promise.resolve({ reportId: 'inc_test_1', photoId: 'pho_test_1' }),
};

function incidentRouteCalls() {
  return [
    ['GET /api/workflow/incidents', () => getIncidents(incidentRequest('/api/workflow/incidents'))],
    [
      'POST /api/workflow/incidents',
      () => postIncidents(incidentRequest('/api/workflow/incidents', { method: 'POST', body: '{}' })),
    ],
    [
      'GET /api/workflow/incidents/[reportId]',
      () => getIncidentById(incidentRequest('/api/workflow/incidents/inc_test_1'), reportParams),
    ],
    [
      'GET /api/workflow/incidents/[reportId]/photos/[photoId]',
      () =>
        getIncidentPhoto(
          incidentRequest('/api/workflow/incidents/inc_test_1/photos/pho_test_1'),
          photoParams,
        ),
    ],
    [
      'GET /api/workflow/curator/incidents',
      () => getCuratorIncidents(incidentRequest('/api/workflow/curator/incidents')),
    ],
    [
      'GET /api/workflow/curator/incidents/clusters',
      () => getIncidentClusters(incidentRequest('/api/workflow/curator/incidents/clusters')),
    ],
    [
      'POST /api/workflow/curator/incidents/[reportId]/review',
      () =>
        postIncidentReview(
          incidentRequest('/api/workflow/curator/incidents/inc_test_1/review', {
            method: 'POST',
            body: '{}',
          }),
          reportParams,
        ),
    ],
    [
      'POST /api/workflow/curator/incidents/[reportId]/redactions',
      () =>
        postIncidentRedactions(
          incidentRequest('/api/workflow/curator/incidents/inc_test_1/redactions', {
            method: 'POST',
            body: '{}',
          }),
          reportParams,
        ),
    ],
    [
      'POST /api/workflow/curator/incidents/[reportId]/export',
      () =>
        postIncidentExport(
          incidentRequest('/api/workflow/curator/incidents/inc_test_1/export', {
            method: 'POST',
            body: '{}',
          }),
          reportParams,
        ),
    ],
  ];
}

test('incident endpoints fail closed without authentication and never leak photo bytes', async () => {
  for (const [label, call] of incidentRouteCalls()) {
    const res = await call();
    assert.equal(res.status, 401, label);
    assert.equal(res.headers.get('cache-control'), 'no-store', label);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff', label);
    assert.match(res.headers.get('content-type') ?? '', /application\/json/, label);
    const body = await res.json();
    assert.equal(body.error.code, 'UNAUTHORIZED', label);
  }

  // The photo endpoint must return a JSON error envelope, not image bytes.
  const photoRes = await getIncidentPhoto(
    incidentRequest('/api/workflow/incidents/inc_test_1/photos/pho_test_1'),
    photoParams,
  );
  const photoBody = Buffer.from(await photoRes.arrayBuffer());
  assert.equal(photoBody.subarray(0, 4).toString('latin1').startsWith('\u0089PNG'), false);
  assert.equal(photoBody[0], 0x7b, 'unauthenticated photo response must be JSON ({)');
});

test('incident endpoints reject an invalid bearer token without exposing data', async () => {
  const res = await getIncidents(
    incidentRequest('/api/workflow/incidents', {
      headers: { Authorization: `Bearer ${'x'.repeat(32)}` },
    }),
  );
  assert.equal(res.status, 401);
  const body = await res.json();
  assert.equal(body.error.code, 'UNAUTHORIZED');
});

test('incident route modules expose only their intended methods (Next returns 405 otherwise)', () => {
  const surfaces = [
    { name: 'incidents collection', route: { GET: getIncidents, POST: postIncidents }, allowed: ['GET', 'POST'] },
    { name: 'incident detail', route: { GET: getIncidentById }, allowed: ['GET'] },
    { name: 'incident photo', route: { GET: getIncidentPhoto }, allowed: ['GET'] },
    { name: 'curator queue', route: { GET: getCuratorIncidents }, allowed: ['GET'] },
    { name: 'curator clusters', route: { GET: getIncidentClusters }, allowed: ['GET'] },
    { name: 'curator review', route: { POST: postIncidentReview }, allowed: ['POST'] },
    { name: 'curator redactions', route: { POST: postIncidentRedactions }, allowed: ['POST'] },
    { name: 'curator export', route: { POST: postIncidentExport }, allowed: ['POST'] },
  ];
  for (const { name, route, allowed } of surfaces) {
    for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) {
      if (!allowed.includes(method)) {
        assert.equal(route[method], undefined, `${name} must not export ${method}`);
      }
    }
  }
});


test('Next.js /api/health returns 200 JSON in demo mode without fs path errors', async () => {
  const res = await getHealth();
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.status, 'ok');
  assert.equal(body.service, 'parkenexeus-api');
  assert.equal(body.dataMode, 'demo');
});

test('Next.js /api/facilities excludes demo records by default and includes them with includeDemo=true', async () => {
  const emptyRes = await getFacilities(new Request('http://localhost/api/facilities'));
  assert.equal(emptyRes.status, 200);
  const emptyBody = await emptyRes.json();
  assert.equal(emptyBody.items.length, 0);
  assert.equal(emptyBody.meta.demoIncluded, false);

  const demoRes = await getFacilities(
    new Request('http://localhost/api/facilities?includeDemo=true'),
  );
  assert.equal(demoRes.status, 200);
  const demoBody = await demoRes.json();
  assert.equal(demoBody.items.length, 5);
  assert.equal(demoBody.meta.demoIncluded, true);
  assert.ok(demoBody.items.every((item) => item.displayName.startsWith('[DEMO DATA]')));
});

test('Next.js /api/facilities rejects invalid bbox with 400 JSON', async () => {
  const res = await getFacilities(new Request('http://localhost/api/facilities?bbox=bad'));
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.error.code, 'INVALID_BBOX');
});

test('Next.js /api/facilities/[id] returns labelled demo record and 404 for unknown/malformed id', async () => {
  const okRes = await getFacilityById(new Request('http://localhost/api/facilities/fac_demo_002'), {
    params: Promise.resolve({ id: 'fac_demo_002' }),
  });
  assert.equal(okRes.status, 200);
  const okBody = await okRes.json();
  assert.equal(okBody.id, 'fac_demo_002');
  assert.ok(okBody.displayName.startsWith('[DEMO DATA]'));

  const badRes = await getFacilityById(new Request('http://localhost/api/facilities/%E0%A4%A'), {
    params: Promise.resolve({ id: '%E0%A4%A' }),
  });
  assert.equal(badRes.status, 404);
  const badBody = await badRes.json();
  assert.equal(badBody.error.code, 'NOT_FOUND');
});

test('production route child keeps demo disabled and denies workflow when DB is absent', () => {
  const script = `
    import assert from 'node:assert/strict';
    import { GET as facilities } from './app/api/facilities/route.js';
    import { GET as detail } from './app/api/facilities/[id]/route.js';
    import { GET as occupancy } from './app/api/workflow/operator/occupancy/route.js';
    import { GET as incidents } from './app/api/workflow/incidents/route.js';
    import { GET as photo } from './app/api/workflow/incidents/[reportId]/photos/[photoId]/route.js';
    assert.equal(process.env.NODE_ENV, 'production');
    const listRes = await facilities(new Request('http://localhost/api/facilities?includeDemo=true'));
    assert.equal(listRes.status, 200);
    const list = await listRes.json();
    assert.equal(list.items.length, 0);
    assert.equal(list.meta.demoIncluded, false);
    const detailRes = await detail(new Request('http://localhost/api/facilities/fac_demo_002'),
      { params: Promise.resolve({ id: 'fac_demo_002' }) });
    assert.equal(detailRes.status, 404);
    for (const response of [
      await occupancy(new Request('http://localhost/api/workflow/operator/occupancy')),
      await incidents(new Request('http://localhost/api/workflow/incidents')),
      await photo(new Request('http://localhost/api/workflow/incidents/inc/photos/pho'),
        { params: Promise.resolve({ reportId: 'inc', photoId: 'pho' }) }),
    ]) {
      assert.equal(response.status, 503);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal((await response.json()).error.code, 'PRODUCTION_DB_NOT_CONFIGURED');
    }
  `;
  execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: process.cwd(),
    env: { ...process.env, NODE_ENV: 'production', DATABASE_URL: '', PARKENEXEUS_SINGLE_INSTANCE_DEV: '' },
    stdio: 'pipe',
  });
});
