# PARKENEXEUS — QA Test Results

**STATUS: LOCAL SUITE PASSING; REAL-POSTGRESQL SUITE BLOCKED (SKIPPED LOCALLY)**
**Latest result (2026-12-24, branch `feature/commercial-hardening`, base commit `a1fbf86`):**
**171 tests, 170 passed, 0 failed, 1 skipped.**

## Scope

The developer and independent QA suites cover:
- health response and demo/licensed data modes;
- public visibility requiring verified state, all authorization booleans, evidence, verified timestamp and non-demo status;
- demo inclusion only for literal `includeDemo=true`, forced demo labels and non-disclosure of hidden records;
- identical 404 for unverified and unknown IDs, no hidden-record field leakage and no personal-data fields/values;
- bbox parsing, geographic bounds, inclusive filtering, locality length and matching, limit boundaries and metadata;
- stale/unknown availability never exposing a current free-space count;
- HTTP routing, error envelopes, 405/OPTIONS behavior, CORS and malformed request handling;
- P0 release gates: fail-closed production DB configuration, unreachable-Postgres 503 without secret leakage, signed occupancy/auth binding, revision/nonce races;
- PostgreSQL kernel (mocked/faked `pg`): fail-closed on SUPERUSER, BYPASSRLS, INHERIT, table owner and unknown SQL role; pinned `search_path`; exact `SET LOCAL ROLE` per logical role; sanitized 503 on connect failure;
- disposable-test-DB guard: refuses production server overlap (including loopback/DNS aliases), non-disposable database names, and same/missing runtime login;
- migration static least privilege: no `TRUNCATE`/`DROP DATABASE`, runtime roles `NOINHERIT NOBYPASSRLS` with no DDL/ownership grants, RLS role gating on `current_user`;
- map provenance: 3-state building-height classification (provider >5 m / 5 m provider default estimate / no height data), local ODbL fallback reports no height data and never extrudes, landmark categorization, road hierarchy ordering, and exact attribution strings;
- incident evidence workflow: JPEG/PNG magic-byte validation (SVG/HTML/PDF/HEIC/EXIF-stripping/polyglot/dimension rejects), private content-addressed storage and tenant isolation, redaction gate before approval/export, separation of duties, duplicate linking within the geohash-7 freshness window, exact freshness labels at 59/60/90/120/121, reviewed-only clustering exclusions/threshold, curator-only audit-logged draft export, mocked Postgres parity, and migration-002 kernel assertions;
- incident UI/route surface: Next route handlers fail closed unauthenticated with no-store envelopes and no photo bytes; the allowed-method surface is asserted (405 is framework-provided); the redaction endpoint persists/replaces regions and approval then needs no redaction payload;
- evidence storage and cluster activity: adapter fail-closed in production without driver/root, hosted/local-only explicit fail-closed config, staged commit/dedupe, crash-after-rename promotion recovery across adapter restart, pending-reference markers and expiry, no rollback deletion of committed objects, unreferenced grace-period cleanup and pending protection, deterministic concurrent same-content submission failure and reconcile-vs-writer serialization, reconciliation retention (staging 24 h, rejected 30 days, unreferenced grace 24 h) never removing approved/shared/pending objects, mocked PostgreSQL reconciliation advisory-lock ordering/rollback/unlock/privilege checks, and cluster states/labels at 59/60/90/120/121 minutes with pending/rejected/duplicates excluded;
- forecast/recommendation/assistant pipeline: 15/30/60 horizons, withheld without authorized history/staleness/frozen metadata and never numeric, baseline + 80% uncertainty when qualified, verified-only explainable recommendations that never present unknown/stale availability as free, and grounded assistant refusal with zero verified records.

## Results

Command: `npm test` (Node `node --test "backend/tests/**/*.test.js"`).

- tests: **171**
- pass: **170**
- fail: **0**
- skipped: **1**

The skipped test is `PostgreSQL real-DB integration: disposable DB, separated admin/NOBYPASSRLS runtime, SQL RLS/grants, and concurrency`. It requires `PARKENEXEUS_TEST_ADMIN_DATABASE_URL` pointing at an isolated test PostgreSQL server. **No PostgreSQL server exists in this environment, so no real SQL was executed. The skip is not a pass.**

Other local checks: `npm run lint` pass, `npm run typecheck` pass, `npm run build` pass.

## Remaining unverified

- Real-PostgreSQL execution of `001_commercial_schema.sql`, RLS policies, grants, the dual-pool concurrency test, and the reconciliation advisory-lock/curator-role path (locally blocked: no disposable PostgreSQL server).
- Behavior of `SECURITY DEFINER` helpers and the public view under a non-superuser migration owner (see `docs/RELEASE_SAFETY.md`).
- Authenticated browser-level smoke test.
- Frontend-specific independent reviewer pass. API adversarial QA does not replace UI review.
- CI workflow execution on GitHub (`.github/workflows/ci.yml` is configured but has not run).
- Live licensed-data ingestion; `backend/data/facilities.json` is intentionally empty.
- Production deployment and production endpoint smoke test (not authorized on this branch).
