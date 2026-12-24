# PARKENEXEUS — Task Register

## Current state

- Branch: `feature/commercial-hardening`, base commit `3d882d7`.
- Measured locally on 2026-12-23: **160 tests / 159 pass / 1 skip**, `lint`, `typecheck` and `build` pass.
- The skip is the real-PostgreSQL integration suite (no server in this environment).
- No deployment or production verification was performed from this branch.

## Done on this branch

| ID | Task | Evidence |
|---|---|---|
| D1 | Read-only backend API | `backend/src/**` |
| D2 | Authorization-first data filtering | Hidden/unverified records excluded; demo opt-in only |
| D3 | Independent adversarial API QA | `backend/tests/qa/**` |
| D4 | Responsive discovery frontend | `app/page.tsx`, `app/globals.css` |
| D5 | Same-origin Next.js API integration | `app/api/**` |
| D6 | Commercial hardening snapshot | Postgres kernel, signed curator workflow, Nagpur map/ingest, AI modules, P0 gates (`3d882d7`) |
| D7 | Release-safety handoff: test-DB guard review, runtime privilege kernel (`NOINHERIT`, pinned `search_path`), migration least-privilege hardening, CI workflow | `backend/src/pg-test-guard.js`, `backend/src/postgres-repository.js`, `backend/migrations/001_commercial_schema.sql`, `.github/workflows/ci.yml`, `docs/RELEASE_SAFETY.md` |
| D8 | 3D Nagpur map legibility: 3-state building-height provenance + legend, local fallback no-height state, landmark categories, road hierarchy | `app/components/InteractiveMap.tsx`, `app/components/SpatialMap.tsx`, `backend/src/map-provider.js`, `backend/src/basemap.js`, `docs/MAP_PROVIDER_ARCHITECTURE.md` |
| D9 | C2a incident evidence workflow (backend only): private geotagged photo evidence, sanitization/redaction, reviewer dedup, reviewed-only clustering, draft export | `backend/src/incidents.js`, `backend/src/incident-service.js`, `backend/src/incident-images.js`, `backend/src/private-storage.js`, `backend/migrations/002_incidents.sql`, `app/api/workflow/incidents/**`, `app/api/workflow/curator/incidents/**`, `docs/INCIDENT_EVIDENCE_WORKFLOW.md` |
| D10 | C2b incident UI + route tests: reporter form, curator queue/detail, redaction editor endpoint, reviewed-only clusters, draft export preview/download, unauthenticated route envelopes | `app/components/IncidentWorkflow.tsx`, `app/page.tsx`, `app/globals.css`, `app/api/workflow/curator/incidents/[reportId]/redactions/route.js`, `backend/migrations/003_incident_redaction_replace.sql`, `backend/tests/api/next-routes.test.js` |
| D11 | RC sprint: evidence storage adapter contract (fail-closed production, staged commit, reconciliation) and fresh-vs-historical cluster states | `backend/src/private-storage.js`, `backend/src/evidence-reconcile.js`, `backend/scripts/evidence-reconcile.js`, `backend/src/incidents.js`, `backend/src/incident-service.js`, `app/components/IncidentWorkflow.tsx`, `backend/tests/api/private-storage.test.js`, `backend/tests/api/evidence-reconcile.test.js` |

## Remaining

| ID | Item | Owner | Status |
|---|---|---|---|
| Q1 | Authenticated browser/API smoke test | Owner + reviewer | Pending |
| R1 | Independent frontend/browser review | Reviewer | Pending |
| P1 | Licensed external parking-data source | Owner + researcher | Blocked; source terms not verified |
| P2 | Operator authorization and facility conditions | Owner + operators | Blocked; no real verified facilities |
| DB1 | Execute migration + disposable-DB integration suite on a real isolated PostgreSQL cluster | Developer + reviewer | Blocked in this environment (no PostgreSQL server) |
| CI1 | First CI workflow run on GitHub | PM | Configured, not run |

## Product boundaries

No payments, reservations, IoT sensors, CCTV, facial recognition, enforcement, user accounts or geolocation. Demo fixtures are synthetic and labelled. Real public inventory stays empty until data-use rights, operator authorization and conditions are evidenced.
