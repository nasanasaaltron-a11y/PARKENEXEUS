// Client-safe pure value predicates.
// Kept free of Node built-ins so both backend modules and browser components
// (for example the incident form's client-side validation mirror) can import them.

const CANONICAL_UTC_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;

export function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

export function isNonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

export function isCanonicalUtcTimestamp(value) {
  if (!isNonEmptyString(value) || !CANONICAL_UTC_RE.test(value)) return false;
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return false;
  const roundTrip = new Date(ms).toISOString();
  return value.length === 20 ? roundTrip.slice(0, 19) + 'Z' === value : roundTrip === value;
}
