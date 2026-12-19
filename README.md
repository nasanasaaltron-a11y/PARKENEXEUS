# PARKENEXEUS

PARKENEXEUS is a verification-first urban parking and mobility intelligence platform for Nagpur. The current preview contains public parking discovery, an interactive geographic map, an intelligence workspace foundation and an enterprise partner information page. The read-only API exposes facility provenance, authorization status, conditions and availability freshness.

## Current data status

There are **no verified public parking facilities** in the repository yet. `backend/data/facilities.json` intentionally remains empty until a data-use licence, operator authorization and facility conditions are evidenced. The synthetic records in `backend/data/facilities.demo.json` are for interface demonstrations only and are clearly labelled `[DEMO DATA]`.

The Discover and Intelligence workspaces use MapLibre with an OpenFreeMap basemap and community-mapped OpenStreetMap context. OSM parking features are not field-verified or proof of legal parking. Facility markers come only from API records with coordinates. No booking, payment, device geolocation, live occupancy feed, traffic sensor feed, AI land detection or municipal parcel integration is connected.

## Run locally

Requirements: Node.js 20+.

```bash
npm install
npm run dev
```

Open http://localhost:3000. Product routes include `/` (Discover), `/intelligence` (read-only geospatial workspace) and `/enterprise` (partner information and onboarding contact). The Next.js app exposes the read-only API at:

- `GET /api/health`
- `GET /api/facilities?locality=<text>&limit=50&includeDemo=true`
- `GET /api/facilities/<id>`

The standalone API in `backend/` can also be run independently:

```bash
cd backend
PORT=3001 npm start
npm test
```

## Checks

```bash
npm run lint
npm run typecheck
npm run build
cd backend && npm test
```

## Authorization rule

A record is publicly discoverable only when its source-use right, operator authorization and conditions are verified with evidence. Unverified records fail closed and are hidden. Do not scrape websites or infer permission from a map listing.

See [the API contract](docs/API_CONTRACT.md), [data model](docs/DATA_MODEL.md), and [data authorization policy](docs/DATA_AUTHORIZATION_POLICY.md).

## Preview and production boundaries

- Feature work is developed on review branches and must pass build, API, accessibility and security checks before merge.
- A Vercel preview is not a production release. Production `main` is kept separate until an explicit release decision.
- The enterprise page is an informational partner entry point. It does not create accounts, collect submissions or persist partner records.
- The Intelligence workspace is read-only. Candidate, shortage, traffic and ward datasets remain unavailable until authorised source integrations and verification workflows exist.
- The PostGIS migration in `backend/migrations/` is authored but not applied to a provisioned database.
