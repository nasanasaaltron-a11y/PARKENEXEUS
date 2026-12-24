// Fail-closed repository configuration factory.
// Production (NODE_ENV === "production") REQUIRES a valid postgres:// or postgresql://
// DATABASE_URL unless explicitly opted into single-instance local dev
// (PARKENEXEUS_SINGLE_INSTANCE_DEV=true). Single-process file/memory repositories
// are never silently substituted when DATABASE_URL is missing or Postgres is unreachable.

import pg from 'pg';
import { createPostgresRepository } from './postgres-repository.js';
import { createRepository } from './repository.js';

const { Pool } = pg;

export function resolveRepositoryMode(env = process.env) {
  const isProd = env?.NODE_ENV === 'production';
  const dbUrl = typeof env?.DATABASE_URL === 'string' ? env.DATABASE_URL.trim() : '';
  const singleInstanceDev = env?.PARKENEXEUS_SINGLE_INSTANCE_DEV === 'true';

  if (isProd && singleInstanceDev) {
    return {
      configured: false,
      mode: 'local_dev_override_forbidden_in_production',
      reason:
        'PARKENEXEUS_SINGLE_INSTANCE_DEV is forbidden when NODE_ENV=production; dedicated PostgreSQL DATABASE_URL is required.',
    };
  }

  if (dbUrl) {
    let parsed;
    try {
      parsed = new URL(dbUrl);
    } catch {
      return {
        configured: false,
        mode: 'invalid_database_url',
        reason: 'DATABASE_URL is malformed',
      };
    }
    if (parsed.protocol !== 'postgres:' && parsed.protocol !== 'postgresql:') {
      return {
        configured: false,
        mode: 'unsupported_database_protocol',
        reason: 'Production DATABASE_URL must use postgres:// or postgresql://',
      };
    }
    return {
      configured: true,
      mode: 'postgres',
      reason: null,
    };
  }

  if (isProd) {
    return {
      configured: false,
      mode: 'unconfigured_fail_closed',
      reason:
        'Production transactional DB (DATABASE_URL) is not configured; single-process file/memory repository is disabled in production.',
    };
  }

  const dbFile =
    typeof env?.PARKENEXEUS_WORKFLOW_DB === 'string' && env.PARKENEXEUS_WORKFLOW_DB.trim().length > 0
      ? env.PARKENEXEUS_WORKFLOW_DB.trim()
      : null;

  return {
    configured: true,
    mode: dbFile ? 'single_instance_file_dev' : 'single_instance_memory_dev',
    reason: null,
    dbFile,
  };
}

export function createWorkflowRepositoryFromEnv(env = process.env) {
  const status = resolveRepositoryMode(env);
  if (!status.configured) {
    return { repo: null, status };
  }

  if (status.mode === 'postgres') {
    const dbUrl = env.DATABASE_URL.trim();
    const pool = new Pool({
      connectionString: dbUrl,
      max: 10,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 30_000,
    });
    // Guard against unhandled background idle-client errors; surface failures synchronously per-tx
    pool.on('error', () => {});
    return {
      repo: createPostgresRepository({ pool }),
      status: { configured: true, mode: 'postgres', reason: null },
    };
  }

  return {
    repo: createRepository({ dbFile: status.dbFile }),
    status: { configured: true, mode: status.mode, reason: null },
  };
}
