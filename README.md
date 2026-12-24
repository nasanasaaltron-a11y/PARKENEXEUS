# PARKENEXEUS — Verification-First Nagpur Parking Discovery

Production-hardened parking discovery platform separating **curator-verified authorized facilities** from **isolated OSM research candidates**, built on Next.js 15 App Router, MapLibre GL JS 3D (OpenFreeMap Liberty online vector tiles + opt-in Terrarium DEM + local ODbL fallback), and least-privilege PostgreSQL persistence.

See [SOURCES_AND_LICENSES.md](SOURCES_AND_LICENSES.md) for the complete source, license, height-provenance, and attribution register.

## Core Security & Verification Invariants

- **Strict curator authorization & HMAC signing**: Public discovery serves only current curator-approved facilities carrying valid HMAC-SHA256 signatures, non-revoked/non-expired approvals, and deterministic SHA-256 static-field digests. Legacy unsigned static approvals are disabled.
- **Fail-closed production boundaries**:
  - `NODE_ENV=production` refuses `PARKENEXEUS_SINGLE_INSTANCE_DEV=true` (`local_dev_override_forbidden_in_production`).
  - Missing `DATABASE_URL` in production fails closed (`503 PRODUCTION_DB_NOT_CONFIGURED`) across `/api/workflow/**` and keeps `/api/facilities` empty (`dataMode: "unpopulated"`).
  - Unreachable, unmigrated, or overly privileged (`SUPERUSER`, `BYPASSRLS`, table owner) PostgreSQL connections fail closed (`503 DATABASE_UNAVAILABLE` / `DATABASE_PRIVILEGE_VIOLATION`) across `/api/health`, `/api/facilities`, `/api/facilities/[id]`, `/api/assistant`, and `/api/workflow/**` with zero silent local fallback and zero credential leakage.
  - Synthetic demo routes/flags (`includeDemo=true`, `/api/facilities/fac_demo_*`) are disabled unconditionally in production.
  - OSM candidate discovery (`/api/candidates`) is default OFF in production (`403 CANDIDATES_DISABLED`).
- **Least-privilege PostgreSQL runtime architecture**:
  - Schema migration/DDL runs strictly under a privileged migration admin owner.
  - Runtime connections must use a dedicated **non-owner, `NOSUPERUSER`, `NOBYPASSRLS`, `NOINHERIT`** database login.
  - Transactions verify runtime role safety (`rolsuper = false`, `rolbypassrls = false`, `rolinherit = false` / `NOINHERIT`, `owns_tables = false`) and call `SET LOCAL ROLE` (`parkenexeus_public_ro`, `parkenexeus_auth_ro`, `parkenexeus_verifier_ro`, `parkenexeus_operator_rw`, `parkenexeus_curator_rw`); RLS policies check kernel `current_user` rather than spoofable custom GUC role flags.
- **3D Map Honesty**:
  - Online 3D extrusions distinguish provider-rendered heights (`render_height > 5m`, raw OSM tags unverified) from OpenMapTiles `5m` provider default estimates.
  - Optional SRTM/GMTED2010 DEM terrain relief (`1.8×` vertical exaggeration) is opt-in (`OFF` by default; no SLA) and never labels flat maps as terrain.
- **Withheld Forecasts**: Forecasts stay withheld without per-facility `>= 168h` continuous cadence, frozen model SHA-256 metadata, and strictly post-training out-of-time holdout validation.

## Required & Optional Environment Variables (Names Only)

Never commit credentials, database URLs, or HMAC secrets to version control.

| Variable | Scope | Description |
| --- | --- | --- |
| `NODE_ENV` | Production | Must be `production` in deployment. |
| `DATABASE_URL` | Production Runtime | Dedicated **non-owner `NOBYPASSRLS` `NOINHERIT`** PostgreSQL runtime DSN (`postgres://` or `postgresql://`). |
| `CURATOR_SIGNING_SECRET` | Production Runtime | HMAC-SHA256 signing key (`>= 16` chars); never defaults. |
| `ENABLE_RESEARCH_CANDIDATES` | Optional | Defaults `false` in production; `true` enables `/api/candidates`. |
| `PARKENEXEUS_SINGLE_INSTANCE_DEV` | Non-Prod Only | Forbidden when `NODE_ENV=production`; dev-only override (`true`). |
| `PARKENEXEUS_WORKFLOW_DB` | Non-Prod Only | Local JSON repository path for `single_instance_file_dev`. |
| `PARKENEXEUS_EVIDENCE_STORAGE_DRIVER` | Optional | Evidence storage driver; `local` is the explicit single-instance local-only driver. No shared durable hosted driver is implemented, so production/hosted fails closed unless local-only mode is acknowledged. |
| `PARKENEXEUS_EVIDENCE_STORAGE_ROOT` | Optional | Evidence storage root (default `backend/data/private/`, git-ignored). Required in production/local-only mode. Originals and redacted derivatives are never statically served. |
| `PARKENEXEUS_EVIDENCE_STORAGE_LOCAL_ONLY` | Optional | Must be exactly `true` to acknowledge explicit single-instance local-disk storage in non-hosted production. Explicit hosted deployment always rejects local storage. |
| `PARKENEXEUS_EVIDENCE_STAGING_TTL_HOURS` | Optional | Staging and pending-reference marker TTL used by `npm run evidence:reconcile` (default `24`). |
| `PARKENEXEUS_EVIDENCE_REJECTED_RETENTION_DAYS` | Optional | Retention for rejected/duplicate evidence (default `30`); approved evidence is never removed. |
| `PARKENEXEUS_EVIDENCE_UNREFERENCED_GRACE_HOURS` | Optional | Grace before unreferenced committed evidence (e.g. crash leftovers) is removed by reconciliation (default `24`). |
| `PARKENEXEUS_FRESHNESS_WINDOW_MINUTES` | Optional | Incident freshness window; clamped to `60..120` (default `90`). |
| `PARKENEXEUS_CLUSTER_MIN_REPORTS` | Optional | Minimum approved reports per geohash cell for clustering; never below `2` (default `3`). |
| `PARKENEXEUS_TEST_ADMIN_DATABASE_URL` | Integration Test | Privileged maintenance DSN used **solely** to create/migrate/drop a brand-new `parkenexeus_ephem_*` test DB. Never point at `DATABASE_URL`. |
| `PARKENEXEUS_TEST_RUNTIME_DATABASE_URL` | Integration Test (Opt) | Distinct non-owner runtime DSN for `postgres-integration.test.js` (if omitted, test creates an ephemeral `NOSUPERUSER NOBYPASSRLS NOINHERIT` test role). |
| `PARKENEXEUS_ALLOW_NONLOCAL_TEST_DB` | Integration Test (Opt) | Set to `true` to acknowledge a non-loopback/private test PostgreSQL host when `DATABASE_URL` is unavailable. Default refuses public hosts. |
| `PARKENEXEUS_REQUIRE_PG_INTEGRATION` | CI Only | Set to `true` by the mandatory CI PostgreSQL job: a missing admin DSN fails instead of skipping. Never set for local runs. |

## Database Migration & Non-Owner Runtime Provisioning

1. **Apply migrations as DBA / schema admin owner** (not the app runtime login), in order:

   ```bash
   psql "$ADMIN_DATABASE_URL" -v ON_ERROR_STOP=1 -f backend/migrations/001_commercial_schema.sql
   psql "$ADMIN_DATABASE_URL" -v ON_ERROR_STOP=1 -f backend/migrations/002_incidents.sql
   psql "$ADMIN_DATABASE_URL" -v ON_ERROR_STOP=1 -f backend/migrations/003_incident_redaction_replace.sql
   ```

   All three migrations must be applied in order: `001` is the commercial kernel,
   `002` adds the incident evidence tables/RLS, and `003` grants the curator the
   region-replacement delete used by the redaction editor.

2. **Provision dedicated non-owner `NOBYPASSRLS` `NOINHERIT` runtime principal** (set a strong random secret in your secrets manager; placeholder shown):

   ```sql
   CREATE ROLE parkenexeus_runtime
     NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS NOREPLICATION LOGIN
     PASSWORD '<GENERATED_SECRET>';
   GRANT CONNECT ON DATABASE <DB_NAME> TO parkenexeus_runtime;
   GRANT parkenexeus_public_ro, parkenexeus_auth_ro, parkenexeus_verifier_ro,
         parkenexeus_operator_rw, parkenexeus_curator_rw TO parkenexeus_runtime;
   ```

3. **Set `DATABASE_URL`** in the deployment environment using `parkenexeus_runtime` (not the schema admin/owner).

## Verification & Integration Test Commands

```bash
npm install
npm test
npm run lint
npm run typecheck
npm run build
```

Run the **non-destructive disposable PostgreSQL integration suite** against an isolated PostgreSQL server (it creates a fresh `parkenexeus_ephem_*` DB, verifies privilege fail-closed rules, tests real `SET LOCAL ROLE` + RLS + dual-pool concurrency, and drops only the disposable DB):

CI runs this suite **mandatorily** in `.github/workflows/ci.yml` against an ephemeral `postgres:16` service container with throwaway container-only credentials (`PARKENEXEUS_REQUIRE_PG_INTEGRATION=true`); no remote admin database secret is used. Locally you still need your own isolated PostgreSQL server:

```bash
PARKENEXEUS_TEST_ADMIN_DATABASE_URL="postgresql://<admin_user>:<admin_pw>@<test_host>:5432/postgres" \
  node --test backend/tests/api/postgres-integration.test.js
```

Without the DSN the suite skips locally (a skip is not a pass). To require execution explicitly:

```bash
PARKENEXEUS_REQUIRE_PG_INTEGRATION=true \
  PARKENEXEUS_TEST_ADMIN_DATABASE_URL="postgresql://<admin_user>:<admin_pw>@<test_host>:5432/postgres" \
  node --test backend/tests/api/postgres-integration.test.js
```

## Release Prerequisites & Remaining Blockers

- **Live PostgreSQL SQL execution**: Not verified in this local environment because no PostgreSQL binary or running container engine was present. Must execute all three migrations (`001_commercial_schema.sql`, `002_incidents.sql`, `003_incident_redaction_replace.sql`) + `postgres-integration.test.js` against an actual PostgreSQL server before production cutover.
- **External credentials & licensing**: Live inventory requires provisioning PostgreSQL runtime credentials, `CURATOR_SIGNING_SECRET`, operator/curator accounts in `organizations`/`users`, and curator-reviewed municipal/operator data licenses.
- **Third-party map/terrain SLA**: OpenFreeMap tiles and AWS Terrarium DEM are public best-effort open-data endpoints without commercial SLA; evaluate self-hosted PMTiles + regional DEM tiles before guaranteed-SLA commercial launch.
