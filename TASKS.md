# PARKENEXEUS — Task Register

**Target:** complete product build first; production deployment later.
**Current active feature branch:** `feat/enterprise-and-intelligence-workspaces`
**Current stacked pull request:** [PR #10](https://github.com/nasanasaaltron-a11y/PARKENEXEUS/pull/10)

## Delivered in feature branches

| Area | Delivered | Evidence |
|---|---|---|
| Discover | Responsive facility discovery, filters, provenance and detail states | `app/page.tsx` |
| Discover map | Coordinate-backed MapLibre map centred on Nagpur | `app/DiscoveryMap.tsx` |
| Read-only API | Health, list and detail endpoints | `app/api/**`, `backend/src/**` |
| Data governance | Fail-closed publication rules, demo opt-in, source and authorization checks | `backend/src/store.js`, `backend/tests/**` |
| Intelligence | Map workspace, study-area views, source catalogue and honest empty states | `app/intelligence/**` |
| Enterprise | Partner information and onboarding workflow page | `app/enterprise/**` |
| Geospatial schema | Initial PostGIS migration authored, not applied | PR #8 |
| QA baseline | 59 backend regression tests pass | Vercel build logs |
| Preview validation | Discover, Intelligence, Enterprise and API routes returned HTTP 200 | Vercel preview deployment `dpl_3LNmfzuU1MLdtZXym2nsPDdfztti` |

## Active / required before product completion

| Priority | Work item | Status | Gate |
|---|---|---|---|
| P0 | Finish and review Discover/Intelligence/Enterprise frontend | In progress | Browser QA, accessibility |
| P0 | Consolidate stacked PRs and run full CI | Pending | Clean PR graph, green checks |
| P0 | Validate PostGIS migration on disposable PostGIS | Blocked | Disposable DB access |
| P0 | Choose and provision database provider | Blocked | Owner approval, budget and credentials |
| P0 | Implement server-side auth and organisation roles | Not started | Auth provider and security design |
| P1 | Operator facility submission and evidence workflow | Not started | Auth, storage and partner policy |
| P1 | Review queue, publication workflow and audit UI | Not started | Auth, database and RBAC |
| P1 | Licensed Nagpur data inventory and source agreements | Blocked | NMC/operator/source permissions |
| P1 | Ward/parcel/land-use ingestion | Blocked | Authoritative datasets and terms |
| P1 | Traffic and parking demand observations | Blocked | Traffic Police/operator partnership |
| P2 | AI land candidate pipeline and human review | Not started | Licensed imagery, parcel data, labelled samples |
| P2 | Parking-gap analytics and report export | Not started | Verified supply and demand observations |
| P2 | Monitoring, backups, runbooks and load testing | Not started | Production architecture |

## Current verification

- Latest feature preview: `dpl_3LNmfzuU1MLdtZXym2nsPDdfztti` — READY.
- Next.js production compilation: passed.
- Lint and type validation: completed by Vercel build.
- Static page generation: 6/6.
- Backend tests: 59 passed, 0 failed, 0 skipped.
- Preview smoke: `/`, `/intelligence`, `/enterprise`, `/api/health`, `/api/facilities`, `/api/facilities?includeDemo=true` all HTTP 200.
- Runtime error/fatal logs in checked 30-minute window: none returned.

## Product boundaries still in force

No live parking availability, reservations, payments, operator account portal, municipal feeds, satellite-derived land detection, traffic feeds or AI model outputs are currently connected. Do not present them as implemented. Production `main` is not updated by PR #10.
