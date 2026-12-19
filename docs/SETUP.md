# PARKENEXEUS — Setup and Run

The backend API lives in `backend/` and has **zero dependencies**: no `npm install` is needed
or wanted.

## Prerequisites

- Node.js 24 or newer (verified here with Node v24.22.1, npm 11.19.1 on Windows).
- Nothing else. No database, no external service, no credentials.

## Layout

```
backend/package.json                 type: module; scripts: start, test
backend/src/server.js                HTTP entry point (PORT env, default 3000)
backend/src/app.js                   createApp({ store }) request handler
backend/src/store.js                 loads backend/data/*.json, visibility + query logic
backend/src/validate.js              bbox / limit / locality / includeDemo parsing
backend/data/facilities.json         licensed real records; [] until a source is verified
backend/data/facilities.demo.json    synthetic demo fixtures (see docs/DEMO_FIXTURES.md)
backend/tests/api/*.test.js          node:test suite (no network)
```

## Run the API

From the repository root:

```powershell
cd backend
npm start
```

Default port is `3000` and the default bind address is `127.0.0.1` (loopback only). Override
with `PORT` and `HOST`:

```powershell
# PowerShell
$env:PORT=3001; npm start
$env:HOST='0.0.0.0'; npm start   # only if you deliberately want all interfaces
```

```bash
# bash
PORT=3001 npm start
```

Expected startup line (the effective URL is logged):

```text
PARKENEXEUS API listening on http://127.0.0.1:3001 (dataMode: demo)
```

## Run the tests

```powershell
cd backend
npm test
```

Verified output on this machine (Node v24.22.1):

```text
ℹ tests 26
ℹ suites 0
ℹ pass 26
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
```

The tests bind an ephemeral port on `127.0.0.1`; they never call the internet.

## Endpoint examples

All examples assume the API is running on `http://localhost:3001`. On Windows use
`curl.exe` (in Windows PowerShell, `curl` is an alias for `Invoke-WebRequest`).

### Health

```powershell
curl.exe http://localhost:3001/health
```

```json
{"status":"ok","service":"parkenexeus-api","version":"0.1.0","timestamp":"2026-12-19T08:57:25.883Z","dataMode":"demo"}
```

### Facilities list (public discovery)

```powershell
curl.exe "http://localhost:3001/facilities"
```

With only the demo data and no licensed records, the public list is empty by design:

```json
{"items":[],"meta":{"total":0,"returned":0,"generatedAt":"2026-12-19T08:57:25.913Z","demoIncluded":false}}
```

### Facilities list with demo data

```powershell
curl.exe "http://localhost:3001/facilities?includeDemo=true"
```

Returns the five synthetic records with `isDemo: true`, `displayName` prefixed
`[DEMO DATA]`, and `meta.demoIncluded: true`. Filters can be combined:

```powershell
curl.exe "http://localhost:3001/facilities?bbox=13.0,52.0,13.8,52.8&locality=Demo&limit=10&includeDemo=true"
```

| Param | Rules |
| --- | --- |
| `bbox` | `minLon,minLat,maxLon,maxLat`; 4 finite numbers, lon −180..180, lat −90..90, min ≤ max. Invalid → `400 INVALID_BBOX`. |
| `locality` | Case-insensitive substring match. Empty/absent = no filter. |
| `includeDemo` | Literal `true` includes demo records. Anything else excludes them. |
| `limit` | Integer 1–200, default 50. Invalid → `400 INVALID_LIMIT`. |

### Facility detail

```powershell
curl.exe "http://localhost:3001/facilities/fac_demo_002"
curl.exe "http://localhost:3001/facilities/unknown-id"
```

The first returns the labelled demo record with `200`; the second returns:

```json
{"error":{"code":"NOT_FOUND","message":"Facility not found"}}
```

with `404`. Unverified records answer exactly like unknown ids: the API never discloses
whether a hidden record exists.

### Error behavior

- `400` `INVALID_BBOX` / `INVALID_LIMIT` / `INVALID_LOCALITY` for malformed query parameters
  (locality is capped at 100 characters).
- `400` `INVALID_REQUEST` for a malformed request target.
- `404` `NOT_FOUND` for unknown routes or facility ids.
- `405` `METHOD_NOT_ALLOWED` for any method other than `GET` (and `OPTIONS`).
- `500` `INTERNAL` for unexpected server errors; no stack traces or internal paths leak.
- Every response carries `Access-Control-Allow-Origin: http://localhost:3000`,
  `Access-Control-Allow-Methods: GET, OPTIONS`, `Access-Control-Allow-Headers: Content-Type`
  and `Vary: Origin`. `OPTIONS` returns `204`. No credentials header is sent.

## Troubleshooting

- **Port already in use** (`EADDRINUSE`): run with `PORT=3001` (or any free port).
- **`curl` behaves oddly in PowerShell**: use `curl.exe`.
- **No facilities in the public list**: expected until a licensed, verified source is
  loaded into `backend/data/facilities.json`. Use `includeDemo=true` to see synthetic data.
