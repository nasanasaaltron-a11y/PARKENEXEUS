# PARKENEXEUS — Frontend Integration Contract (handoff to ChatGPT-owned frontend)

**STATUS: AGREED CONTRACT — backend not yet implemented.** The frontend lives on the owner's remote branches (`agent/bootstrap`, `orchestration/phase-1-plan`): Next.js 15.5.9, React 19.1.1, TypeScript 5.8.3 (strict), ESLint 9. The backend does not exist yet; build the frontend against typed fixtures matching the interfaces below.

## API base URL and ports

- API base URL comes from `NEXT_PUBLIC_API_BASE_URL` (e.g. `http://localhost:3001`).
- **Port note (integration decision):** the Next.js dev server uses `3000` by default; the API also defaults to `3000`. When running both locally, start the API with `PORT=3001`. This is a documented integration adjustment, not a contract change.
- Demo mode: request `includeDemo=true` to see labelled synthetic records; the UI must show a visible "DEMO DATA" banner whenever `meta.demoIncluded` is true.

## CORS requirements

The API and frontend are separate origins in local development, so the API must send, on every response:

```
Access-Control-Allow-Origin: http://localhost:3000
Access-Control-Allow-Methods: GET, OPTIONS
Access-Control-Allow-Headers: Content-Type
Vary: Origin
```

`OPTIONS` requests must return `204` with those headers. No credentials/cookies are used (`Access-Control-Allow-Credentials` must NOT be set).

## TypeScript interfaces (recommended, mirrors docs/API_CONTRACT.md)

```ts
export type FacilityType = "surface" | "garage" | "street" | "other";
export type VerificationState = "verified" | "unverified" | "demo";
export type AvailabilityState = "known" | "unknown" | "stale";

export interface Evidence { type: string; reference: string }
export interface Operator { name: string; authorizationVerified: boolean }
export interface Verification {
  state: VerificationState;
  sourceRight: boolean;
  operatorAuthorization: boolean;
  conditionsVerified: boolean;
  evidence: Evidence[];
  verifiedAt: string | null; // ISO 8601
}
export interface Availability {
  state: AvailabilityState;
  spacesFree: number | null;
  spacesTotal: number | null;
  source: string | null;
  observedAt: string | null;
}
export interface SourceInfo {
  name: string; url: string; license: string; attribution: string; retrievedAt: string;
}
export interface Facility {
  id: string; name: string; displayName: string; locality: string; address: string;
  latitude: number; longitude: number; facilityType: FacilityType;
  operator: Operator; verification: Verification; availability: Availability;
  conditions: string[]; source: SourceInfo; isDemo: boolean; disclaimer: string;
}
export interface FacilitiesMeta { total: number; returned: number; generatedAt: string; demoIncluded: boolean }
export interface FacilitiesResponse { items: Facility[]; meta: FacilitiesMeta }
export interface ApiError { error: { code: string; message: string } }
export interface HealthResponse {
  status: "ok"; service: string; version: string; timestamp: string; dataMode: "demo" | "licensed";
}
```

## Endpoints and examples

- `GET /health` → `HealthResponse`. Example: `{ "status": "ok", "service": "parkenexeus-api", "version": "0.1.0", "timestamp": "2026-12-19T14:00:00.000Z", "dataMode": "demo" }`
- `GET /facilities?bbox=minLon,minLat,maxLon,maxLat&locality=<text>&limit=<1-200>&includeDemo=true` → `FacilitiesResponse`.
- `GET /facilities/{id}` → `Facility` or `404 ApiError`.

Error examples:

```json
{ "error": { "code": "INVALID_BBOX", "message": "bbox must be minLon,minLat,maxLon,maxLat with valid ranges" } }
{ "error": { "code": "INVALID_LIMIT", "message": "limit must be an integer between 1 and 200" } }
{ "error": { "code": "NOT_FOUND", "message": "Facility not found" } }
```

Never display server error text as trusted HTML; render as text.

## UI states (all required)

| State | Trigger | Required UI |
| --- | --- | --- |
| Loading | Request in flight | Skeleton/spinner; disable filter submit |
| Empty | `200` with `items: []` | "No facilities found for this area" + keep filters editable |
| Error | Non-2xx or network failure | Message by `error.code`; retry button; no stack traces |
| Offline | `navigator.onLine === false` or fetch throws | Offline notice + retry |
| Demo | `meta.demoIncluded` | Persistent "DEMO DATA — synthetic records" banner |
| Unknown availability | `availability.state !== "known"` | Show "Unknown" (optionally "last seen" for `stale`) — **never** a number |
| Stale availability | `availability.state === "stale"` | "Unknown (stale)" + `observedAt` if present |

## Display rules

- Never render `spacesFree` unless `availability.state === "known"`.
- Always render `source.attribution`, the retrieval/observation timestamps and `disclaimer`.
- Facility markers/details must not imply legal parking availability: show verification state explicitly (Verified / Unverified / Demo).
- No browser geolocation APIs; area input is manual only.
- Operator submission and admin verification screens are UI foundations only — no write endpoints exist in this MVP.
