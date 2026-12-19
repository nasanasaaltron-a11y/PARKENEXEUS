# PARKENEXEUS — Task Register

**Target:** finish the product build first; production deployment later.
**Integration branch:** `fix/intelligence-tsx-and-frontend-polish` (accessibility hardening staged on `qa/accessibility-browser-hardening`)
**Production main:** intentionally unchanged.

## Delivered

| Area | Delivered | Evidence |
|---|---|---|
| Discover | Responsive parking discovery, filters, facility details and provenance | `app/page.tsx` |
| Geographic map | Coordinate-backed MapLibre map centred on Nagpur | `app/DiscoveryMap.tsx` |
| Read-only API | Health, list and detail endpoints | `app/api/**`, `backend/src/**` |
| Public data governance | Fail-closed publication, demo opt-in, source rights, operator authorization and conditions | `backend/src/store.js` |
| Intelligence | Map workspace, study-area focus, source catalogue and honest empty states | `app/intelligence/**` |
| Enterprise | Partner information and onboarding requirements | `app/enterprise/**` |
| PostGIS foundation | Nine-table schema, geometry indexes, provenance, review and audit foundations | `backend/migrations/001_initial_postgis.sql` |
| Migration CI | PostgreSQL 16 + PostGIS 3.4 disposable DB; extension/table/index and fail-closed constraint checks | `.github/workflows/postgis-migration.yml` |
| Import validation | Batch validator for structure, provenance, evidence, duplicate IDs, staged/unverified and demo records | `backend/src/ingest/validate-facility-import.js` |
| Accessibility baseline | Skip navigation, keyboard focus visibility, reduced-motion support, semantic map regions, pressed states and alert announcements | `docs/ACCESSIBILITY_QA.md` |
| Backend regression suite | 68 passed, 0 failed, 0 skipped | GitHub Actions / Vercel preview |
| Preview smoke | Discover, Intelligence, Enterprise and API endpoints all HTTP 200 | PR #14 Vercel preview |

## Next implementation priorities

| Priority | Work item | Status | Gate |
|---|---|---|---|
| P0 | Independent frontend accessibility and browser review | Code-level baseline delivered; manual browser/screen-reader QA pending | Authenticated preview/browser QA |
| P0 | Select and provision persistent PostGIS provider | Blocked | Owner approval, budget and credentials |
| P0 | Server-side authentication and organisation roles | Blocked | Auth provider choice and security design |
| P1 | Protected operator submission endpoint and evidence storage | Blocked | Auth/RBAC, storage and partner policy |
| P1 | Human review queue, publication action and audit-event writes | Blocked | Auth/RBAC and persistent database |
| P1 | Licensed Nagpur parking inventory and source agreements | Blocked | NMC/operator/source permissions |
| P1 | Ward, parcel and land-use ingestion | Blocked | Authoritative datasets and reuse terms |
| P1 | Traffic and parking-demand observations | Blocked | Traffic Police/operator partnership |
| P2 | AI land-candidate pipeline and human review UI | Not started | Licensed imagery, parcel data and labelled samples |
| P2 | Parking-gap analytics and report export | Not started | Verified supply and demand observations |
| P2 | Monitoring, backups, runbooks and load testing | Not started | Production architecture and provider |

## Current verification

- PostGIS migration: passed against an ephemeral PostgreSQL 16 + PostGIS 3.4 database.
- Schema checks: PostGIS + pgcrypto extensions, all nine tables and parking geometry GiST index verified.
- Constraint checks: unverified facilities cannot be inserted as verified; non-aggregate observations are rejected.
- Backend tests: **68 passed, 0 failed, 0 skipped**.
- Vercel preview: READY; Next.js compile, lint/type validation and static generation passed.
- Preview smoke: `/`, `/intelligence`, `/enterprise`, `/api/health`, `/api/facilities` and `/api/facilities?includeDemo=true` all returned HTTP 200.
- Licensed public inventory intentionally remains empty.
- Persistent database migration has **not** been applied; no database provider or credentials are configured.

## Product boundaries

No live parking availability, reservations, payments, operator accounts, municipal feeds, satellite-derived land detection, traffic feeds or AI model outputs are connected. OSM parking features remain community-mapped and unverified. A potential land candidate is not proof of vacancy, ownership, zoning compatibility or permission to operate parking.

No production deployment or merge to `main` is authorised by this task register.
