# PARKENEXEUS — Project Status

**STATUS: COMMERCIAL HARDENING ON FEATURE BRANCH (NOT DEPLOYED FROM THIS BRANCH)**
**Last measured:** 2026-12-24 (local environment, Windows)
**Branch:** `feature/commercial-hardening` (local checkpoint; not pushed or deployed)
**Base commit:** `a1fbf86` (evidence release-gate fix applied on top and committed locally)
**Repository:** `nasanasaaltron-a11y/PARKENEXEUS`

## Measured verification (this branch, this machine)

| Command | Result |
|---|---|
| `npm run lint` | pass |
| `npm run typecheck` | pass |
| `npm test` | **171 tests, 170 pass, 0 fail, 1 skip** |
| `npm run build` | pass |

The single skip is the mandatory real-PostgreSQL integration suite
(`backend/tests/api/postgres-integration.test.js`), which requires
`PARKENEXEUS_TEST_ADMIN_DATABASE_URL`. **Locally BLOCKED: no PostgreSQL server is available
in this environment** (no `psql`/`pg_ctl`/`postgres`/`initdb`, no `docker`/`podman`, no
Postgres service or listener on 5432/5433, no test DSN env, no WSL distro), so **no real SQL
was executed locally. A skip is not a pass and the database suite is NOT locally verified.**
The CI workflow provides a mandatory ephemeral `postgres:16` job with a corrected TAP gate
that fails on real skips/todos/failures, but that job has not been run from this local branch.

## Implemented

- Next.js 15 App Router + React 19 discovery UI with MapLibre GL map and same-origin API routes.
- Zero-dependency Node backend under `backend/` (standalone API server + shared modules).
- PostgreSQL transactional kernel (`backend/migrations/001_commercial_schema.sql`,
  `backend/src/postgres-repository.js`): SERIALIZABLE transactions, FORCE RLS keyed on
  `current_user`, separate migration-owner vs non-owner `NOINHERIT NOBYPASSRLS` runtime roles,
  append-only hash-chained audit log, replay nonces, revision/approval/capacity integrity.
- Signed curator authorization workflow with separation of duties.
- Nagpur map/ingest pipeline with provenance and licence checks.
- AI assistant/candidate/forecast modules with candidate endpoints disabled by default in production.
- P0 release gates: fail-closed production DB configuration, secret hygiene, error sanitization.
- Parking-problem incident evidence workflow (C2a, backend only): private geotagged photos,
  magic-byte validation + EXIF stripping, reviewer redaction/dedup, reviewed-only clustering,
  audit-logged curator draft export (`docs/INCIDENT_EVIDENCE_WORKFLOW.md`).
- Incident workflow UI (C2b): reporter intake, curator queue/detail, redaction editor,
  reviewed-only clusters, draft export preview/download; no send/contact control.
- Opt-in disposable-PostgreSQL integration suite guarded against shared/production targets.
- Evidence release-gate hardening on top of `a1fbf86`: durable staging manifest with
  crash-recoverable commit-before-DB promotion; rollback never deletes committed objects;
  grace-period reconciliation; promotion through DB commit shares PostgreSQL advisory lock
  `88002` (or local transaction queue) with reconciliation; hosted local storage always fails closed;
  non-hosted production local-only mode requires `PARKENEXEUS_EVIDENCE_STORAGE_LOCAL_ONLY=true`;
  CI PostgreSQL TAP gate fails on real skip/todo/failure output.
- CI workflow `.github/workflows/ci.yml` (Node 22: `npm ci`, lint, typecheck, test, build;
  mandatory ephemeral `postgres:16` integration job with no remote admin secret).
  **Not yet executed on GitHub.**

## Browser verification (PM, independent)

Measured against the production server on `http://localhost:3000`:

- Incident reporter and curator views render honest fail-closed states: `DATABASE_URL` and
  `CURATOR_SIGNING_SECRET` are absent, submit is disabled, and queues are empty.
- 23 network requests, 0 failed; no console errors.
- The live 3D map loaded 9 OpenMapTiles building batches: 1 provider-rendered height >5 m
  (max 8 m, unverified raw OSM tags), 8 at the 5 m provider default estimate, 0 with no
  height data.
- **Mobile 375 px live emulation was unavailable** (no viewport tool;
  screenshot/lighthouse/DOM-injection denied). CSS media queries for `<=480 px` exist and
  were reviewed statically only. **Mobile layout is not claimed as visually verified.**

## Outstanding

- Real-PostgreSQL execution of the migration and integration suite on an isolated disposable
  cluster: **locally BLOCKED** (no server); unverified `SECURITY DEFINER`/view behavior under
  a non-superuser owner and the reconciliation lock/RLS path under real SQL.
- No genuinely shared durable hosted evidence-storage driver is implemented; hosted/production
  evidence remains fail-closed unless explicit single-instance local-only mode is acknowledged.
- Local checkpoint commit is not pushed, reviewed remotely, or deployed.
- Authenticated browser/API smoke test and independent frontend review.
- Licensed external parking-data source; operator authorization evidence and verified conditions.
- Production cutover and deployment verification (not authorized in this branch).

Earlier main-branch deployment notes are historical and were not re-verified in this session.
