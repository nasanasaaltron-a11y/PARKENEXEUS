// Non-destructive disposable PostgreSQL test-target safety guards.
// Refuses any shared/production DB target (including hostname/loopback/DNS aliases)
// and guarantees admin migration credentials never silently share runtime role privileges.

import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

const DISPOSABLE_DB_NAME_PATTERN = /^parkenexeus_ephem_[a-z0-9_]{8,40}$/;

// Single source of truth for the only database names a test may create or drop.
// The prefix rule is the protection: any non-disposable name is refused, and the
// same check is repeated immediately before a DROP.
export function assertDisposableDbName(disposableDbName) {
  if (typeof disposableDbName !== 'string' || !DISPOSABLE_DB_NAME_PATTERN.test(disposableDbName)) {
    throw new Error('Disposable database name must match ^parkenexeus_ephem_[a-z0-9_]{8,40}$');
  }
  return disposableDbName;
}

function normalizeHost(rawHost) {
  const host = String(rawHost || '')
    .trim()
    .replace(/^\[(.*)\]$/, '$1')
    .toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '0.0.0.0') {
    return '127.0.0.1';
  }
  return host;
}

// Loopback, RFC1918, link-local and unique-local IPv6 are acceptable by default.
// Public hostnames/IPs require an explicit acknowledgement when no production
// DATABASE_URL is available to compare against (e.g. in CI).
export function isPrivateOrLoopbackHost(rawHost) {
  const host = normalizeHost(rawHost);
  if (host === '127.0.0.1') return true;
  const family = isIP(host);
  if (family === 4) {
    const [a, b] = host.split('.').map(Number);
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
  }
  if (family === 6) {
    return host === '::1' || /^f[cd][0-9a-f]{2}:/.test(host) || host.startsWith('fe80:');
  }
  return false;
}

function assertLocalOrAcknowledged(rawHost, label, allowNonLocal) {
  if (allowNonLocal || isPrivateOrLoopbackHost(rawHost)) return;
  throw new Error(
    `Safety guard: ${label} points at a non-loopback/private host and DATABASE_URL is unavailable to compare; ` +
      'set PARKENEXEUS_ALLOW_NONLOCAL_TEST_DB=true to acknowledge a remote test server',
  );
}

function parsePgTarget(dsn, label) {
  if (typeof dsn !== 'string' || dsn.trim().length === 0) {
    throw new Error(`${label} is required`);
  }
  let parsed;
  try {
    parsed = new URL(dsn.trim());
  } catch {
    throw new Error(`${label} is malformed`);
  }
  if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
    throw new Error(`${label} must use postgres:// or postgresql://`);
  }
  const dbName = parsed.pathname.replace(/^\/+/, '');
  return {
    raw: dsn.trim(),
    host: normalizeHost(parsed.hostname),
    rawHost: parsed.hostname.replace(/^\[(.*)\]$/, '$1').toLowerCase(),
    port: parsed.port || '5432',
    dbName,
    user: decodeURIComponent(parsed.username || ''),
  };
}

async function resolveAliases(host, lookupFn) {
  const normalized = normalizeHost(host);
  const aliases = new Set([normalized, host.toLowerCase()]);
  if (normalized === '127.0.0.1') {
    aliases.add('localhost');
    aliases.add('::1');
  }
  if (!isIP(normalized) && typeof lookupFn === 'function') {
    try {
      const records = await lookupFn(normalized, { all: true });
      for (const rec of records) {
        if (rec?.address) aliases.add(normalizeHost(rec.address));
      }
    } catch {
      // Preserve literal normalized host if unresolvable in offline tests
    }
  }
  return aliases;
}

export async function assertSafeDisposableTestTarget({
  adminUrl,
  runtimeUrl = null,
  prodUrl = null,
  disposableDbName,
  lookupFn = lookup,
  allowNonLocal = false,
} = {}) {
  const admin = parsePgTarget(adminUrl, 'PARKENEXEUS_TEST_ADMIN_DATABASE_URL');

  assertDisposableDbName(disposableDbName);

  let runtime = null;
  if (typeof runtimeUrl === 'string' && runtimeUrl.trim().length > 0) {
    runtime = parsePgTarget(runtimeUrl, 'PARKENEXEUS_TEST_RUNTIME_DATABASE_URL');
    if (!admin.user || !runtime.user) {
      throw new Error(
        'Safety guard: admin and runtime test DSNs must include explicit usernames so role separation is provable',
      );
    }
    if (runtime.raw === admin.raw) {
      throw new Error('Safety guard: runtime test DSN must not equal admin DSN');
    }
    if (runtime.user === admin.user) {
      throw new Error('Safety guard: runtime test role must differ from admin/migration user');
    }
  }

  if (typeof prodUrl === 'string' && prodUrl.trim().length > 0) {
    const prod = parsePgTarget(prodUrl, 'DATABASE_URL');
    const prodAliases = await resolveAliases(prod.rawHost, lookupFn);
    const adminAliases = await resolveAliases(admin.rawHost, lookupFn);

    // Same server (host alias + port) is refused even for a different database name:
    // CREATE/DROP DATABASE and role provisioning are cluster-wide operations.
    const sharesHost = [...adminAliases].some((a) => prodAliases.has(a));
    if (sharesHost && admin.port === prod.port) {
      throw new Error(
        'Safety guard: PARKENEXEUS_TEST_ADMIN_DATABASE_URL targets the same PostgreSQL server as DATABASE_URL',
      );
    }
    if (runtime) {
      const rtAliases = await resolveAliases(runtime.rawHost, lookupFn);
      const rtSharesHost = [...rtAliases].some((a) => prodAliases.has(a));
      if (rtSharesHost && runtime.port === prod.port) {
        throw new Error(
          'Safety guard: PARKENEXEUS_TEST_RUNTIME_DATABASE_URL targets the same PostgreSQL server as DATABASE_URL',
        );
      }
    }
  } else {
    // No production URL to compare against (e.g. CI): default to a local/private
    // test server and require an explicit acknowledgement for anything remote.
    assertLocalOrAcknowledged(
      admin.rawHost,
      'PARKENEXEUS_TEST_ADMIN_DATABASE_URL',
      allowNonLocal,
    );
    if (runtime) {
      assertLocalOrAcknowledged(
        runtime.rawHost,
        'PARKENEXEUS_TEST_RUNTIME_DATABASE_URL',
        allowNonLocal,
      );
    }
  }

  return { admin, runtime, disposableDbName };
}
