// Request handler for the read-only API. Exported separately from server.js so
// tests can mount it on an ephemeral port without touching real HTTP clients.

import { parseBbox, parseIncludeDemo, parseLimit, parseLocality, parseRefPoint } from './validate.js';

// Required by docs/FRONTEND_INTEGRATION.md. No Access-Control-Allow-Credentials:
// the API uses no cookies or credentials.
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': 'http://localhost:3000',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  Vary: 'Origin',
};

const API_VERSION = '0.1.0';
const SERVICE_NAME = 'parkenexeus-api';

function sendJson(res, status, body) {
  const payload = JSON.stringify(body);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(payload);
}

function sendError(res, status, code, message) {
  sendJson(res, status, { error: { code, message } });
}

function handleHealth(res, store) {
  sendJson(res, 200, {
    status: 'ok',
    service: SERVICE_NAME,
    version: API_VERSION,
    timestamp: new Date().toISOString(),
    dataMode: typeof store.dataMode === 'function' ? store.dataMode() : 'demo',
  });
}

function handleFacilitiesList(res, searchParams, store) {
  const bbox = parseBbox(searchParams.get('bbox'));
  if (!bbox.ok) {
    sendError(res, 400, bbox.code, bbox.message);
    return;
  }

  const limit = parseLimit(searchParams.get('limit'));
  if (!limit.ok) {
    sendError(res, 400, limit.code, limit.message);
    return;
  }

  const locality = parseLocality(searchParams.get('locality'));
  if (!locality.ok) {
    sendError(res, 400, locality.code, locality.message);
    return;
  }

  const includeDemo = parseIncludeDemo(searchParams.get('includeDemo'));
  const refPoint = parseRefPoint(searchParams.get('refLat'), searchParams.get('refLon'));
  if (!refPoint.ok) {
    sendError(res, 400, refPoint.code, refPoint.message);
    return;
  }

  const { items, meta } = store.queryFacilities({
    bbox: bbox.value,
    locality: locality.value,
    limit: limit.value,
    includeDemo: includeDemo.value,
    refPoint: refPoint.value,
  });
  sendJson(res, 200, { items, meta });
}

function handleFacilityDetail(res, rawId, store) {
  let id;
  try {
    id = decodeURIComponent(rawId);
  } catch {
    // Malformed percent-encoding can never identify a facility.
    sendError(res, 404, 'NOT_FOUND', 'Facility not found');
    return;
  }

  const facility = store.getFacility(id);
  if (facility === null || facility === undefined) {
    // Same response whether the id is unknown or merely not disclosable.
    sendError(res, 404, 'NOT_FOUND', 'Facility not found');
    return;
  }
  sendJson(res, 200, facility);
}

function parseRequestUrl(rawUrl) {
  try {
    return new URL(rawUrl ?? '/', 'http://localhost');
  } catch {
    // Node's HTTP parser accepts absolute-form targets that `URL` rejects
    // (e.g. `GET http://[ HTTP/1.1`); that is a client error, not a server one.
    return null;
  }
}

function dispatch(req, res, store) {
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method !== 'GET') {
    sendError(res, 405, 'METHOD_NOT_ALLOWED', 'Only GET is supported');
    return;
  }

  const url = parseRequestUrl(req.url);
  if (url === null) {
    sendError(res, 400, 'INVALID_REQUEST', 'Malformed request target');
    return;
  }
  const { pathname } = url;

  if (pathname === '/health') {
    handleHealth(res, store);
    return;
  }

  if (pathname === '/facilities') {
    handleFacilitiesList(res, url.searchParams, store);
    return;
  }

  if (pathname.startsWith('/facilities/')) {
    const rawId = pathname.slice('/facilities/'.length);
    if (rawId === '' || rawId.includes('/')) {
      sendError(res, 404, 'NOT_FOUND', 'Facility not found');
      return;
    }
    handleFacilityDetail(res, rawId, store);
    return;
  }

  sendError(res, 404, 'NOT_FOUND', 'Route not found');
}

export function createApp({ store } = {}) {
  if (
    store === null ||
    store === undefined ||
    typeof store.queryFacilities !== 'function' ||
    typeof store.getFacility !== 'function'
  ) {
    throw new TypeError('createApp requires a store with queryFacilities and getFacility');
  }

  return function handleRequest(req, res) {
    for (const [name, value] of Object.entries(CORS_HEADERS)) {
      res.setHeader(name, value);
    }
    try {
      dispatch(req, res, store);
    } catch {
      // Never leak stack traces or internal messages to clients.
      if (res.headersSent) {
        res.destroy();
        return;
      }
      sendError(res, 500, 'INTERNAL', 'Internal server error');
    }
  };
}
