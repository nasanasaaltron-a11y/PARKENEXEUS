// Server-side authentication, role verification, and signing secret checks.
// Never uses default/fake signing secrets or trusts client-supplied role/org headers.

import { timingSafeEqual } from 'node:crypto';
import { hashToken } from './repository.js';

function constantTimeHexEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  try {
    return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
}

export function getRequiredSigningSecret(env = process.env) {
  const secret = env?.CURATOR_SIGNING_SECRET;
  if (typeof secret !== 'string' || secret.trim().length < 16) {
    return null;
  }
  return secret.trim();
}

export function extractBearerToken(request) {
  const header =
    typeof request?.headers?.get === 'function'
      ? request.headers.get('authorization')
      : request?.headers?.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    const token = header.slice(7).trim();
    if (token.length >= 16 && token.length <= 256) return token;
  }
  return null;
}

/**
 * Authenticates the caller asynchronously against the server-side repository.
 * Fails closed (401/403/503) if missing, disabled, outside allowedRoles, or DB unreachable.
 */
export async function authenticateRequest(request, repo, allowedRoles = []) {
  const token = extractBearerToken(request);
  if (!token) {
    return { ok: false, status: 401, code: 'UNAUTHORIZED', message: 'Bearer authentication token is required' };
  }

  if (!repo || typeof repo.authenticateTokenHash !== 'function') {
    return {
      ok: false,
      status: 503,
      code: 'PRODUCTION_DB_NOT_CONFIGURED',
      message: 'Authentication repository is not configured',
    };
  }

  const presentedHash = hashToken(token);
  let matched;
  try {
    matched = await repo.authenticateTokenHash(presentedHash);
  } catch (err) {
    const status = Number.isInteger(err?.status) ? err.status : 503;
    return {
      ok: false,
      status,
      code: err?.code || 'DATABASE_UNAVAILABLE',
      message: status === 503 ? 'Authentication store is unreachable or unavailable' : 'Authentication error',
    };
  }

  if (
    !matched?.user ||
    !constantTimeHexEqual(presentedHash, matched.user.tokenSha256) ||
    matched.user.status !== 'active'
  ) {
    return { ok: false, status: 401, code: 'UNAUTHORIZED', message: 'Invalid or disabled credentials' };
  }

  if (!matched.org || matched.org.status !== 'active') {
    return { ok: false, status: 403, code: 'ORG_SUSPENDED', message: 'Organization is not active' };
  }

  if (allowedRoles.length > 0 && !allowedRoles.includes(matched.user.role)) {
    return { ok: false, status: 403, code: 'FORBIDDEN', message: 'Caller role is not permitted for this action' };
  }

  return {
    ok: true,
    actor: {
      userId: matched.user.userId,
      orgId: matched.user.orgId,
      orgName: matched.org.name,
      role: matched.user.role,
      displayName: matched.user.displayName,
    },
  };
}
