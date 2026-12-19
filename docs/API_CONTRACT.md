# PARKENEXEUS — API Contract

**STATUS: IMPLEMENTED (api/) at commit `69bda44`, QA and review complete on `feature/mvp-foundation`.**
The zero-dependency Node API under `api/` implements this contract and passes 53 tests (developer 26 + independent QA 27), 0 failed, 0 skipped. This document remains the integration source of truth for the ChatGPT-owned frontend.

## Conventions

- Base URL (local): `http://localhost:${PORT}` with `PORT` default `3000`
- Port note: the ChatGPT-owned Next.js dev server also defaults to `3000`; when running both, start the API with `PORT=3001` and set the frontend `NEXT_PUBLIC_API_BASE_URL=http://localhost:3001` (see docs/FRONTEND_INTEGRATION.md)
- Content type: `application/json; charset=utf-8`
- Read-only API. No authentication in the MVP. No personal data is collected or stored.
- All timestamps are ISO 8601 UTC strings.
- Errors use one shape: `{ "error": { "code": string, "message": string } }`

## Public visibility rule (must be enforced server-side)

A facility appears in public discovery **only if** `verification.state === "verified"` **and** `isDemo === false`.

- Demo records (`isDemo: true`) appear only when `includeDemo=true` is requested, and each carries `isDemo: true` and a `displayName` prefixed `[DEMO DATA]`.
- A location existing is never presented as legally available parking. Unverified records are excluded, not filtered client-side.

## Endpoints

### `GET /health`

Response `200`:

```json
{
  "status": "ok",
  "service": "parkenexeus-api",
  "version": "0.1.0",
  "timestamp": "2026-12-19T14:00:00.000Z",
  "dataMode": "demo"
}
```

`dataMode`: `"demo"` when only synthetic data is loaded, `"licensed"` when a verified licensed source is loaded.

### `GET /facilities`

Query parameters:

| Param | Type | Rules |
| --- | --- | --- |
| `bbox` | string | `minLon,minLat,maxLon,maxLat`. Four plain decimal numbers; `-180 ≤ minLon ≤ maxLon ≤ 180`; `-90 ≤ minLat ≤ maxLat ≤ 90`. Otherwise `400 INVALID_BBOX`. |
| `locality` | string | Case-insensitive substring match, max 100 chars (longer → `400 INVALID_LOCALITY`). Empty/absent = no filter. |
| `includeDemo` | boolean | Literal `true` includes demo records. Anything else excludes them. |
| `limit` | integer | Optional 1–200, default 50. Otherwise `400 INVALID_LIMIT`. |

Response `200`:

```json
{
  "items": [
    {
      "id": "fac_demo_001",
      "name": "Demo Lot A",
      "displayName": "[DEMO DATA] Demo Lot A — synthetic",
      "locality": "Demo City",
      "address": "1 Example Street",
      "latitude": 52.1,
      "longitude": 13.4,
      "facilityType": "surface",
      "operator": { "name": "Synthetic Operator", "authorizationVerified": false },
      "verification": {
        "state": "demo",
        "sourceRight": false,
        "operatorAuthorization": false,
        "conditionsVerified": false,
        "evidence": [{ "type": "synthetic", "reference": "data/facilities.demo.json" }],
        "verifiedAt": null
      },
      "availability": {
        "state": "unknown",
        "spacesFree": null,
        "spacesTotal": 120,
        "source": null,
        "observedAt": null
      },
      "conditions": ["Synthetic record for interface development only"],
      "source": {
        "name": "PARKENEXEUS demo fixtures",
        "url": "local://data/facilities.demo.json",
        "license": "synthetic-demo-only",
        "attribution": "PARKENEXEUS",
        "retrievedAt": "2026-12-19T14:00:00.000Z"
      },
      "isDemo": true,
      "disclaimer": "Verify current rules and signage on site. This is not a guarantee of parking availability."
    }
  ],
  "meta": { "total": 1, "returned": 1, "generatedAt": "2026-12-19T14:00:00.000Z", "demoIncluded": true }
}
```

`total` = matches before `limit`; `returned` = items in this response.

### `GET /facilities/{id}`

- `200` with a single `Facility`. Demo records require no special flag (the record is clearly labelled).
- `404`:

```json
{ "error": { "code": "NOT_FOUND", "message": "Facility not found" } }
```

Never disclose whether a hidden/unverified record exists.

## Error codes

| HTTP | code | When |
| --- | --- | --- |
| 400 | `INVALID_BBOX` | Malformed or out-of-range bbox |
| 400 | `INVALID_LIMIT` | limit not an integer in 1–200 |
| 400 | `INVALID_LOCALITY` | locality longer than 100 characters |
| 404 | `NOT_FOUND` | Unknown facility id |
| 405 | `METHOD_NOT_ALLOWED` | Non-GET method |
| 500 | `INTERNAL` | Unexpected server error (no stack traces to clients) |

## Frontend integration instructions (ChatGPT-owned)

- Start against a typed mock adapter implementing these exact types; swap the adapter base URL when the API runs.
- States to render: loading, empty (no matches), error (by code), unknown availability (`availability.state !== "known"` → show "Unknown", never a number), stale availability, demo-mode banner when `meta.demoIncluded` is true.
- Never display `spacesFree` unless `availability.state === "known"`.
- Always render `source.attribution`, the source last-updated/observed timestamp, and `disclaimer`.
- Do not call any geolocation browser API; all area input is manual.
- Operator submission and admin verification screens are frontend foundations only: no write endpoints exist in this MVP.
