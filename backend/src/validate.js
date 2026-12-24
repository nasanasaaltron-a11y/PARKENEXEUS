// Query-parameter parsing for the read-only API.
// Every parser returns { ok: true, value } or { ok: false, code, message }.

const BBOX_MESSAGE = 'bbox must be minLon,minLat,maxLon,maxLat with valid ranges';
const LIMIT_MESSAGE = 'limit must be an integer between 1 and 200';
const LOCALITY_MESSAGE = 'locality must be at most 100 characters';

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;
const MAX_LOCALITY_LENGTH = 100;

// Plain decimal only: rejects JS numeric literal forms like 0x10, 1e2, Infinity.
const DECIMAL_NUMBER = /^-?\d+(\.\d+)?$/;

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

  const numbers = [];
  for (const part of parts) {
    const value = part.trim();
    if (!DECIMAL_NUMBER.test(value)) return fail('INVALID_BBOX', BBOX_MESSAGE);
    const number = Number(value);
    if (!Number.isFinite(number)) return fail('INVALID_BBOX', BBOX_MESSAGE);
    numbers.push(number);
  }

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
  if (text === '') return ok(null);
  if (text.length > MAX_LOCALITY_LENGTH) return fail('INVALID_LOCALITY', LOCALITY_MESSAGE);
  return ok(text);
}

export function parseIncludeDemo(raw) {
  // Contract: the literal string "true" includes demo records; anything else excludes them.
  return ok(raw === 'true');
}

export function parseRefPoint(rawLat, rawLon) {
  const latEmpty = rawLat === null || rawLat === undefined || String(rawLat).trim() === '';
  const lonEmpty = rawLon === null || rawLon === undefined || String(rawLon).trim() === '';
  if (latEmpty && lonEmpty) return ok(null);
  if (latEmpty || lonEmpty) {
    return fail('INVALID_REF_POINT', 'Both refLat and refLon must be provided together');
  }

  const latText = String(rawLat).trim();
  const lonText = String(rawLon).trim();
  if (!DECIMAL_NUMBER.test(latText) || !DECIMAL_NUMBER.test(lonText)) {
    return fail('INVALID_REF_POINT', 'refLat and refLon must be plain decimal coordinates');
  }

  const latitude = Number(latText);
  const longitude = Number(lonText);
  if (
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180
  ) {
    return fail('INVALID_REF_POINT', 'refLat must be -90..90 and refLon must be -180..180');
  }

  return ok({ latitude, longitude });
}
