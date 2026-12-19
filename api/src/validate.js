// Query-parameter parsing for the read-only API.
// Every parser returns { ok: true, value } or { ok: false, code, message }.

const BBOX_MESSAGE = 'bbox must be minLon,minLat,maxLon,maxLat with valid ranges';
const LIMIT_MESSAGE = 'limit must be an integer between 1 and 200';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

function ok(value) {
  return { ok: true, value };
}

function fail(code, message) {
  return { ok: false, code, message };
}

export function parseBbox(raw) {
  if (raw === null || raw === undefined) return ok(null);
  const text = String(raw).trim();
  if (text === '') return ok(null);

  const parts = text.split(',');
  if (parts.length !== 4) return fail('INVALID_BBOX', BBOX_MESSAGE);

  const numbers = parts.map((part) => {
    const value = part.trim();
    // Number('') is 0, which would silently accept an empty component.
    return value === '' ? Number.NaN : Number(value);
  });
  if (!numbers.every(Number.isFinite)) return fail('INVALID_BBOX', BBOX_MESSAGE);

  const [minLon, minLat, maxLon, maxLat] = numbers;
  if (minLon < -180 || maxLon > 180 || minLat < -90 || maxLat > 90) {
    return fail('INVALID_BBOX', BBOX_MESSAGE);
  }
  if (minLon > maxLon || minLat > maxLat) return fail('INVALID_BBOX', BBOX_MESSAGE);

  return ok({ minLon, minLat, maxLon, maxLat });
}

export function parseLimit(raw) {
  if (raw === null || raw === undefined) return ok(DEFAULT_LIMIT);
  const text = String(raw).trim();
  if (text === '') return ok(DEFAULT_LIMIT);
  if (!/^[0-9]+$/.test(text)) return fail('INVALID_LIMIT', LIMIT_MESSAGE);

  const value = Number(text);
  if (!Number.isSafeInteger(value) || value < 1 || value > MAX_LIMIT) {
    return fail('INVALID_LIMIT', LIMIT_MESSAGE);
  }
  return ok(value);
}

export function parseLocality(raw) {
  if (raw === null || raw === undefined) return ok(null);
  const text = String(raw).trim();
  // The contract defines no error code for locality (unlike bbox/limit), so an
  // over-long value is simply matched literally and finds nothing.
  return ok(text === '' ? null : text);
}

export function parseIncludeDemo(raw) {
  // Contract: the literal string "true" includes demo records; anything else excludes them.
  return ok(raw === 'true');
}
