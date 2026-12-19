# PARKENEXEUS — API Contract

**STATUS: IMPLEMENTED (MVP, read-only).** The standalone Node API and same-origin Next.js route handlers use the same store and validation rules. Latest regression suite: 59 passed, 0 failed.

## Conventions

- Deployed app routes: `/api/health`, `/api/facilities`, `/api/facilities/{id}`.
- Standalone API routes: `/health`, `/facilities`, `/facilities/{id}`.
- Local Next.js app: `http://localhost:3000`; integrated API is same-origin.
- Standalone API: `cd backend && PORT=3001 npm start` (default port 3000).
- Read-only API. No authentication in the MVP. No personal data is collected or stored.
- Timestamps are ISO 8601 UTC strings. Errors use `{ "error": { "code": string, "message": string } }`.

## Public visibility rule (server-enforced)

A facility appears in public discovery only if `verification.state === "verified"`, `isDemo === false`, all three authorization booleans are true, evidence is non-empty and has references, and `verifiedAt` is present.

- Demo records appear only with literal `includeDemo=true`, carry `isDemo: true`, and are prefixed `[DEMO DATA]`.
- Unverified records are excluded from lists and detail; their 404 is indistinguishable from an unknown ID.
- A location existing is never presented as legally available parking.
- `backend/data/facilities.json` intentionally remains empty until source-use rights, operator authorization and conditions have recorded evidence.

## Endpoints

### `GET /health` (deployed: `GET /api/health`)

Response `200` includes `status: "ok"`, `service: "parkenexeus-api"`, `version: "0.1.0"`, ISO timestamp and `dataMode` (`demo` or `licensed`).

### `GET /facilities` (deployed: `GET /api/facilities`)

| Param | Type | Rules |
| --- | --- | --- |
| `bbox` | string | `minLon,minLat,maxLon,maxLat`; four plain decimal numbers in geographic ranges and ordered min/max. Otherwise `400 INVALID_BBOX`. |
| `locality` | string | Case-insensitive substring match, max 100 chars. Longer → `400 INVALID_LOCALITY`. |
| `includeDemo` | boolean | Literal `true` includes labelled demo records. Anything else excludes them. |
| `limit` | integer | Optional 1–200, default 50. Otherwise `400 INVALID_LIMIT`. |

Response: `{ items: Facility[], meta: { total, returned, generatedAt, demoIncluded } }`. `total` counts matches before applying `limit`.

### `GET /facilities/{id}` (deployed: `GET /api/facilities/{id}`)

- `200` with one public or clearly labelled demo `Facility`.
- `404` with `{ "error": { "code": "NOT_FOUND", "message": "Facility not found" } }`.
- Hidden/unverified records are indistinguishable from unknown IDs.

## Error codes

| HTTP | code | When |
| --- | --- | --- |
| 400 | `INVALID_BBOX` | Malformed or out-of-range bbox |
| 400 | `INVALID_LIMIT` | limit not an integer in 1–200 |
| 400 | `INVALID_LOCALITY` | locality longer than 100 characters |
| 400 | `INVALID_REQUEST` | Malformed request target (standalone API) |
| 404 | `NOT_FOUND` | Unknown or non-disclosable facility id |
| 405 | `METHOD_NOT_ALLOWED` | Non-GET method |
| 500 | `INTERNAL` | Unexpected server error; no stack traces to clients |

## Frontend behavior

- Next.js frontend calls same-origin `/api/*`; no external API base URL or CORS setup is needed.
- Loading, empty, error and retry states are rendered.
- Demo mode has a persistent `DEMO DATA` warning. Demo fixtures are opt-in.
- `spacesFree` is shown only when `availability.state === "known"`; stale/unknown values never appear as current numbers.
- Source attribution, retrieval/observation timestamps and disclaimers are rendered in the detail view.
- Area entry is manual; no browser geolocation APIs.
- No write endpoints, booking, payment or operator approval workflow.
