// Production security, rate limiting, candidate feature gating, and safe operational metrics.
// Zero external packages, zero PII stored in logs or metrics.

export const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'geolocation=(), camera=(), microphone=()',
};

export function isCandidatesEndpointEnabled(env = process.env) {
  if (env?.ENABLE_RESEARCH_CANDIDATES === 'true') return true;
  if (env?.ENABLE_RESEARCH_CANDIDATES === 'false') return false;
  // Default OFF in production; enabled only in local non-production development
  return env?.NODE_ENV !== 'production';
}

export function isDemoAccessAllowed(env = process.env) {
  // Disabled unconditionally in production regardless of query params
  return env?.NODE_ENV !== 'production';
}

export function createRateLimiter({ windowMs = 60_000, maxRequests = 120 } = {}) {
  const buckets = new Map();

  function getClientKey(request) {
    const forwarded =
      typeof request?.headers?.get === 'function'
        ? request.headers.get('x-forwarded-for')
        : request?.headers?.['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim().length > 0) {
      return forwarded.split(',')[0].trim();
    }
    return request?.socket?.remoteAddress || 'loopback';
  }

  function check(request, nowMs = Date.now()) {
    const key = getClientKey(request);
    let bucket = buckets.get(key);
    if (!bucket || nowMs >= bucket.resetAt) {
      bucket = { count: 0, resetAt: nowMs + windowMs };
      buckets.set(key, bucket);
    }
    bucket.count += 1;

    // Prevent unbounded memory growth from synthetic rotating headers
    if (buckets.size > 5000) {
      for (const [k, b] of buckets.entries()) {
        if (nowMs >= b.resetAt) buckets.delete(k);
      }
    }

    const remaining = Math.max(0, maxRequests - bucket.count);
    const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - nowMs) / 1000));
    const allowed = bucket.count <= maxRequests;

    return {
      allowed,
      headers: {
        'X-RateLimit-Limit': String(maxRequests),
        'X-RateLimit-Remaining': String(remaining),
        ...(allowed ? {} : { 'Retry-After': String(retryAfterSec) }),
      },
    };
  }

  return { check };
}

const metricsState = {
  startedAtMs: Date.now(),
  totalRequests: 0,
  rateLimitedRequests: 0,
  errorResponses: 0,
};

export function recordMetric(status) {
  metricsState.totalRequests += 1;
  if (status === 429) metricsState.rateLimitedRequests += 1;
  if (status >= 500) metricsState.errorResponses += 1;
}

export function getOperationalMetrics(nowMs = Date.now()) {
  return {
    uptimeSeconds: Math.max(0, Math.floor((nowMs - metricsState.startedAtMs) / 1000)),
    totalRequests: metricsState.totalRequests,
    rateLimitedRequests: metricsState.rateLimitedRequests,
    errorResponses: metricsState.errorResponses,
  };
}
