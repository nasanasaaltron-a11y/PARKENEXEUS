// Unit tests for the disposable-PostgreSQL-target safety guard.
// No database is contacted: DNS resolution is injected and only URL parsing runs.

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  assertDisposableDbName,
  assertSafeDisposableTestTarget,
  isPrivateOrLoopbackHost,
} from '../../src/pg-test-guard.js';

const VALID_DISPOSABLE = 'parkenexeus_ephem_abcd1234';

test('disposable database name guard accepts only parkenexeus_ephem_* identifiers', () => {
  assert.equal(assertDisposableDbName(VALID_DISPOSABLE), VALID_DISPOSABLE);
  for (const bad of [
    '',
    'parkenexeus',
    'postgres',
    'production',
    'parkenexeus_ephem_short',
    'parkenexeus_ephem_ABCD1234',
    'parkenexeus_ephem_abcd-1234',
    'other_ephem_abcd1234',
    null,
    undefined,
    123,
  ]) {
    assert.throws(() => assertDisposableDbName(bad), /Disposable database name/);
  }
});

test('admin DSN may not be the production DSN', async () => {
  await assert.rejects(
    () =>
      assertSafeDisposableTestTarget({
        adminUrl: 'postgresql://admin:pw@127.0.0.1:5432/parkenexeus',
        prodUrl: 'postgresql://app:pw@127.0.0.1:5432/parkenexeus',
        disposableDbName: VALID_DISPOSABLE,
      }),
    /same PostgreSQL server/,
  );
});

test('admin DSN may not share a server with production even for a different database name', async () => {
  await assert.rejects(
    () =>
      assertSafeDisposableTestTarget({
        adminUrl: 'postgresql://admin:pw@localhost:5432/postgres',
        prodUrl: 'postgresql://app:pw@127.0.0.1:5432/parkenexeus',
        disposableDbName: VALID_DISPOSABLE,
      }),
    /same PostgreSQL server/,
  );
});

test('DNS aliases are resolved before comparing against a production target', async () => {
  const lookups = [];
  await assert.rejects(
    () =>
      assertSafeDisposableTestTarget({
        adminUrl: 'postgresql://admin:pw@db-alias.internal:5432/postgres',
        prodUrl: 'postgresql://app:pw@10.20.30.40:5432/parkenexeus',
        disposableDbName: VALID_DISPOSABLE,
        lookupFn: async (host) => {
          lookups.push(host);
          return [{ address: '10.20.30.40', family: 4 }];
        },
      }),
    /same PostgreSQL server/,
  );
  assert.deepEqual(lookups, ['db-alias.internal']);
});

test('a distinct host/port from production is accepted', async () => {
  const safe = await assertSafeDisposableTestTarget({
    adminUrl: 'postgresql://admin_user:pw@127.0.0.1:5433/postgres',
    runtimeUrl: 'postgresql://runtime_user:pw@127.0.0.1:5433/postgres',
    prodUrl: 'postgresql://prod_user:pw@127.0.0.1:5432/parkenexeus',
    disposableDbName: VALID_DISPOSABLE,
  });
  assert.equal(safe.disposableDbName, VALID_DISPOSABLE);
  assert.equal(safe.runtime.user, 'runtime_user');
});

test('runtime DSN must be an explicit, distinct login', async () => {
  await assert.rejects(
    () =>
      assertSafeDisposableTestTarget({
        adminUrl: 'postgresql://admin:pw@127.0.0.1:5433/postgres',
        runtimeUrl: 'postgresql://admin:pw2@127.0.0.1:5433/postgres',
        disposableDbName: VALID_DISPOSABLE,
      }),
    /runtime test role must differ/,
  );
  await assert.rejects(
    () =>
      assertSafeDisposableTestTarget({
        adminUrl: 'postgresql://admin:pw@127.0.0.1:5433/postgres',
        runtimeUrl: 'postgresql://127.0.0.1:5433/postgres',
        disposableDbName: VALID_DISPOSABLE,
      }),
    /explicit usernames/,
  );
  await assert.rejects(
    () =>
      assertSafeDisposableTestTarget({
        adminUrl: 'postgresql://127.0.0.1:5433/postgres',
        runtimeUrl: 'postgresql://runtime:pw@127.0.0.1:5433/postgres',
        disposableDbName: VALID_DISPOSABLE,
      }),
    /explicit usernames/,
  );
});

test('runtime DSN may not target the production server', async () => {
  await assert.rejects(
    () =>
      assertSafeDisposableTestTarget({
        adminUrl: 'postgresql://admin:pw@127.0.0.1:5433/postgres',
        runtimeUrl: 'postgresql://runtime:pw@127.0.0.1:5432/parkenexeus',
        prodUrl: 'postgresql://app:pw@127.0.0.1:5432/parkenexeus',
        disposableDbName: VALID_DISPOSABLE,
      }),
    /same PostgreSQL server/,
  );
});

test('without a production URL the test host must be loopback/private unless acknowledged', async () => {
  await assert.rejects(
    () =>
      assertSafeDisposableTestTarget({
        adminUrl: 'postgresql://admin:pw@db.example.com:5432/postgres',
        disposableDbName: VALID_DISPOSABLE,
      }),
    /non-loopback\/private host/,
  );

  await assert.rejects(
    () =>
      assertSafeDisposableTestTarget({
        adminUrl: 'postgresql://admin:pw@127.0.0.1:5432/postgres',
        runtimeUrl: 'postgresql://runtime:pw@db.example.com:5432/postgres',
        disposableDbName: VALID_DISPOSABLE,
      }),
    /PARKENEXEUS_TEST_RUNTIME_DATABASE_URL points at a non-loopback\/private host/,
  );

  const acknowledged = await assertSafeDisposableTestTarget({
    adminUrl: 'postgresql://admin:pw@db.example.com:5432/postgres',
    runtimeUrl: 'postgresql://runtime:pw@db.example.com:5432/postgres',
    disposableDbName: VALID_DISPOSABLE,
    allowNonLocal: true,
  });
  assert.equal(acknowledged.admin.rawHost, 'db.example.com');

  const privateTarget = await assertSafeDisposableTestTarget({
    adminUrl: 'postgresql://admin:pw@10.20.30.40:5432/postgres',
    disposableDbName: VALID_DISPOSABLE,
  });
  assert.equal(privateTarget.admin.host, '10.20.30.40');

  assert.equal(isPrivateOrLoopbackHost('localhost'), true);
  assert.equal(isPrivateOrLoopbackHost('127.0.0.1'), true);
  assert.equal(isPrivateOrLoopbackHost('10.1.2.3'), true);
  assert.equal(isPrivateOrLoopbackHost('172.20.0.1'), true);
  assert.equal(isPrivateOrLoopbackHost('172.32.0.1'), false);
  assert.equal(isPrivateOrLoopbackHost('192.168.1.5'), true);
  assert.equal(isPrivateOrLoopbackHost('8.8.8.8'), false);
  assert.equal(isPrivateOrLoopbackHost('db.example.com'), false);
});

test('malformed or non-postgres DSNs are refused with a labelled error', async () => {
  await assert.rejects(
    () => assertSafeDisposableTestTarget({ adminUrl: '', disposableDbName: VALID_DISPOSABLE }),
    /PARKENEXEUS_TEST_ADMIN_DATABASE_URL is required/,
  );
  await assert.rejects(
    () =>
      assertSafeDisposableTestTarget({
        adminUrl: 'mysql://admin:pw@127.0.0.1:5433/postgres',
        disposableDbName: VALID_DISPOSABLE,
      }),
    /must use postgres:\/\/ or postgresql:\/\//,
  );
  await assert.rejects(
    () =>
      assertSafeDisposableTestTarget({
        adminUrl: 'not a dsn',
        disposableDbName: VALID_DISPOSABLE,
      }),
    /PARKENEXEUS_TEST_ADMIN_DATABASE_URL is malformed/,
  );
  await assert.rejects(
    () =>
      assertSafeDisposableTestTarget({
        adminUrl: 'postgresql://admin:pw@127.0.0.1:5433/postgres',
        prodUrl: 'not a dsn',
        disposableDbName: VALID_DISPOSABLE,
      }),
    /DATABASE_URL is malformed/,
  );
});
