# PARKENEXEUS — Demo Fixtures

## What the demo data is

`backend/data/facilities.demo.json` contains **five entirely synthetic parking records** used
only to develop and demonstrate the interface. They are not real parking facilities and
must never be presented as ones.

Every record:

- has `isDemo: true`;
- has `verification.state: "demo"` with all authorization booleans `false` and no verified
  evidence (`verifiedAt: null`);
- has a `displayName` prefixed `[DEMO DATA]` (the API re-applies the prefix if a file
  omits it);
- has `source.attribution: "PARKENEXEUS demo fixtures"` and a fixed
  `source.retrievedAt` timestamp;
- carries a `disclaimer` stating it is synthetic and that on-site signage must be
  verified;
- is excluded from public discovery. It is returned only when `includeDemo=true` is
  requested, or by id through the detail endpoint (where it stays labelled).

Coordinates are plausible city-centre values chosen to exercise bounding-box filtering.
Names, operators, addresses and availability feeds are invented placeholders
("Demo Lot A", "Synthetic Operator", "Demo sensor feed (synthetic)").

## Why there are no real facilities

The project's authorization policy (`docs/DATA_AUTHORIZATION_POLICY.md`) requires four
things before any facility can be published: a documented right to use the source, operator
authorization, verified conditions, and recorded evidence. No source has passed that test
yet, so `backend/data/facilities.json` stays `[]` and the public API intentionally returns
nothing. Fabricating real-looking facilities, permissions, availability or legal status
would bypass that policy, so demo data is the only data shipped.

`dataMode` in `GET /health` reports `"demo"` while no verified licensed record exists, and
`"licensed"` once one does.

## Fixture inventory

| id | Name | Availability state | Purpose |
| --- | --- | --- | --- |
| `fac_demo_001` | Demo Lot A — synthetic | `unknown` | Baseline record with an unknown occupancy |
| `fac_demo_002` | Demo Garage B — synthetic | `known` (42/200) | Fresh observation rendering |
| `fac_demo_003` | Demo Street C — synthetic | `stale` | Stale observation: never shows a number as current |
| `fac_demo_004` | Demo Lot D — synthetic | `unknown` | Far-away coordinates for bbox filtering |
| `fac_demo_005` | Demo Garage E — synthetic | `known` (7/80) | Second city for locality filtering |

Availability semantics follow `docs/DATA_MODEL.md`: only `state: "known"` may expose
`spacesFree`; `unknown` and `stale` always return `spacesFree: null` even if a raw file
contains a number.

## How to see them

```powershell
cd backend
npm start
curl.exe "http://localhost:3001/facilities?includeDemo=true"
curl.exe "http://localhost:3001/facilities/fac_demo_002"
```

The frontend must show a persistent "DEMO DATA" banner whenever `meta.demoIncluded` is
`true` (see `docs/FRONTEND_INTEGRATION.md`).

## Rules for adding or changing fixtures

- Keep them obviously synthetic: no real operator, brand, address or facility.
- Keep `isDemo: true`, `verification.state: "demo"`, the `[DEMO DATA]` prefix, source
  attribution/`retrievedAt`, and the disclaimer on every record.
- Mix availability states, but never give `unknown`/`stale` a current free-space number.
- Do not copy real availability, permissions or legal status into a demo record.
- Run `cd backend; npm test` after any change; `backend/tests/api/*.test.js` asserts the labelling,
  visibility and availability invariants.
