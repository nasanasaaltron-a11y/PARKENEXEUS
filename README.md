# PARKENEXEUS

PARKENEXEUS is a verification-first parking discovery MVP. It provides a responsive discovery interface and a read-only API with facility provenance, authorization status, conditions and availability freshness.

## Current data status

There are **no verified public parking facilities** in the repository yet. `backend/data/facilities.json` intentionally remains empty until a data-use licence, operator authorization and facility conditions are evidenced. The synthetic records in `backend/data/facilities.demo.json` are for interface demonstrations only and are clearly labelled `[DEMO DATA]`.

A map-like panel in the current MVP is a schematic UI illustration, not a geographic map or navigation service. No booking, payment, device geolocation or live occupancy feed is connected.

## Run locally

Requirements: Node.js 20+.

```bash
npm install
npm run dev
```

Open http://localhost:3000. The Next.js app exposes the read-only API at:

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
