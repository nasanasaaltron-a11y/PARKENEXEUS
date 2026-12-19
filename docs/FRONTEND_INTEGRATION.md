# PARKENEXEUS — Frontend Integration

**STATUS: IMPLEMENTED (MVP).** The frontend and same-origin read API are integrated in the Next.js App Router. Stack: Next.js 15.5.9, React 19.1.1, TypeScript 5.8.3, ESLint 9.

## Runtime routes

The browser calls the same origin:

- `GET /api/health`
- `GET /api/facilities?bbox=&locality=&limit=&includeDemo=true`
- `GET /api/facilities/{id}`

The handlers reuse the backend store and validators in `backend/src/`. No external API base URL or CORS configuration is required for the deployed app. For the standalone API, see `docs/API_CONTRACT.md`.

## UI states and behavior

| State | Trigger | Implemented UI |
| --- | --- | --- |
| Loading | Request in flight | Loading indicator; submit button disabled |
| Empty | `200` with `items: []` | Empty state and reset filters |
| Error | Network or non-2xx response | Error text and retry |
| Demo | `includeDemo=true` | Persistent `DEMO DATA` banner |
| Unknown availability | State is not `known` | "Availability unknown"; never show a current count |
| Stale availability | State is `stale` | Unknown status with last-observed time |

## Display and safety rules

- Never render `spacesFree` unless `availability.state === "known"`.
- Display source attribution, retrieved/observed timestamps and facility disclaimer.
- Show verification status explicitly; demo facilities are never described as verified.
- No browser geolocation APIs; area input is manual only.
- No booking, payment, accounts, operator submission writes or admin verification endpoints.
- The map-like panel is a **schematic illustration**, not a geographic map, live map tiles or navigation service. Marker placement is not coordinate-accurate.
- Real public inventory is empty until authorization evidence and source terms are verified.
