# Release Safety Review — PostgreSQL kernel, test-DB guard, and RLS

**Date:** 2026-12-23
**Branch:** `feature/commercial-hardening` (base commit `3d882d7`; handoff changes uncommitted, PM commits after review)
**Environment:** Windows, Node local, **no PostgreSQL server available**

## Verification status

**CONFIGURED BUT NOT VERIFIED for real SQL execution.** Everything below was reviewed
statically or exercised with a faked `pg` Pool in `node:test`. The disposable-database
integration suite (`backend/tests/api/postgres-integration.test.js`) reports a **skip**
without `PARKENEXEUS_TEST_ADMIN_DATABASE_URL`; a skip is not a pass.

## Files reviewed

- `backend/src/pg-test-guard.js` (test-target safety guard)
- `backend/tests/api/postgres-integration.test.js` (opt-in real-DB suite)
- `backend/migrations/001_commercial_schema.sql` (roles, RLS, grants, definer functions)
- `backend/src/postgres-repository.js` (per-transaction privilege kernel)
- `backend/src/security.js` (rate limiting, headers, metrics; no DB role logic)

## Findings and fixes

| # | Severity | Finding | Fix |
|---|---|---|---|
| 1 | High | Guard only refused a production overlap when host **and** db name matched. `CREATE/DROP DATABASE` and role provisioning are cluster-wide, so a maintenance DSN on the production server (`.../postgres`) was allowed. | Guard now refuses any admin/runtime DSN sharing host alias + port with `DATABASE_URL`, regardless of database name. |
| 2 | Medium | A runtime DSN without an explicit username (or with the admin username) passed the `runtime.user && admin.user` short-circuit. | Guard requires explicit usernames and a runtime login distinct from the admin login. |
| 3 | Medium | The `parkenexeus_ephem_*` name check existed only at creation; cleanup interpolated the name into `DROP DATABASE` unguarded. | Exported `assertDisposableDbName()`; it is called at creation **and** immediately before the drop. |
| 4 | High | Integration cleanup dropped `IF EXISTS` the disposable name even if the database pre-existed or this run never created it, and the claimed ownership marker was never verified. | Cleanup drops only after `CREATE DATABASE` succeeded in this run, verifies the marker row, re-validates the prefix, and drops the ephemeral role only if this run created it. |
| 5 | High | Runtime privilege kernel checked `rolsuper`, `rolbypassrls`, table ownership, but not `rolinherit`. An INHERIT login silently holds every granted role's privileges. | `rolinherit` is selected and the transaction fails closed (`DATABASE_PRIVILEGE_VIOLATION`) unless it is exactly `false`. |
| 6 | High | `search_path` was not pinned. A schema named after the login (first in the default `"$user", public` path) or a temp table could shadow the public kernel tables. | Each transaction runs `SET LOCAL search_path = public, pg_catalog, pg_temp` before the privilege check and role switch. |
| 7 | Medium | Migration roles were only created `IF NOT EXISTS`; a pre-existing role with `BYPASSRLS`/`SUPERUSER` was silently accepted, and group roles defaulted to `INHERIT`. | The migration re-asserts `NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS NOREPLICATION` with `ALTER ROLE` on every run. |
| 8 | Medium | `PUBLIC` kept the default `CREATE` privilege on schema `public` and the database, so runtime logins had a DDL surface despite having no grants. | Migration revokes `CREATE` on schema `public` and on the current database from `PUBLIC`. |
| 9 | Medium | `parkenexeus_public_ro` had `SELECT` on raw `occupancy_observations` (org/operator identifiers) and an RLS branch allowing every row. | Grant and policy removed; `public_ro` reads only the sanitized `public_verified_facilities` view. |

## Verified by review / static tests

- Role gating in every RLS policy keys on PostgreSQL kernel `current_user`, never a GUC
  role flag. `app.current_org_id` / `app.current_user_id` are only used for tenant/actor
  scoping and every GUC-using policy also gates on `current_user`.
- The transaction privilege check queries `pg_roles` for `session_user` (the login), runs
  before `SET LOCAL ROLE`, and switches to whitelisted `parkenexeus_*` kernel roles only.
- The migration contains no `TRUNCATE` and no `DROP DATABASE`; no runtime role receives
  `ALL`, `CREATE`, `TRIGGER`, `REFERENCES`, `TRUNCATE`, ownership, or `WITH GRANT OPTION`.
- `DELETE` is granted only on `request_nonces`; `audit_log` receives no `UPDATE`/`DELETE`
  grants (append-only trigger additionally blocks owner mutation).
- The only shared-DB destructive statement in the tree is the guarded `DROP DATABASE` in
  the integration cleanup (finding 4). `DELETE FROM request_nonces` is scoped by `WHERE`.

## Remaining unverified / residual risks

1. **Never executed against a real PostgreSQL server here.** The migration may still fail
   on a real cluster (ACL ownership, role-admin rights). Run the integration suite before
   release.
2. **`SECURITY DEFINER` helpers and the `public_verified_facilities` view under FORCE RLS.**
   They execute as the migration admin. If the admin is a plain table owner (not
   superuser/`BYPASSRLS`), policies keyed on `current_user` may match nothing and the
   helpers/view could return zero rows. The integration suite assumes a privileged admin;
   this dependency is unverified and must be tested with the production admin role.
3. **Tenant GUC is app-controlled.** `app.current_org_id` is set by the runtime after
   `SET LOCAL ROLE`; the kernel role check is unspoofable, but tenant scoping assumes no
   SQL injection into the session. RLS role gating does not rely on the GUC.
4. **Audit hash chain is computed in application code.** `append_audit_event` accepts
   caller-supplied `prev_hash`/`entry_hash`; the database does not recompute or verify the
   chain. A compromised operator session could append internally consistent forged rows.
5. **Runtime login provisioning is a deployment responsibility.** The repo has no script
   that creates the login, its `NOINHERIT` attribute, or its role memberships; the
   integration suite creates an ephemeral equivalent only. The app fails closed if the
   login is SUPERUSER/BYPASSRLS/INHERIT/owner, but cannot detect membership in a
   superuser role with `SET ROLE` rights.
6. **CI PostgreSQL job configured and mandatory, but not yet executed on GitHub.**
   `.github/workflows/ci.yml` is valid YAML (parsed with PyYAML) but was never pushed/run in
   this session. The `postgres-integration` job now starts an ephemeral `postgres:16` service
   container with throwaway container-only credentials, sets
   `PARKENEXEUS_REQUIRE_PG_INTEGRATION=true`, references no repository secret, and fails if
   the suite skips or fails. Its actual GitHub execution remains unverified.
7. **No production or browser verification.** Nothing in this review validates a
   deployment.

## How to verify with a real database

```bash
# Isolated, disposable test cluster only (never DATABASE_URL):
export PARKENEXEUS_TEST_ADMIN_DATABASE_URL='postgresql://admin:...@127.0.0.1:5433/postgres'
export PARKENEXEUS_TEST_RUNTIME_DATABASE_URL='postgresql://runtime_login:...@127.0.0.1:5433/postgres'
node --test backend/tests/api/postgres-integration.test.js
```

The suite creates a fresh `parkenexeus_ephem_*` database, runs the migration as admin,
provisions/validates a `NOSUPERUSER NOBYPASSRLS NOINHERIT` runtime login, exercises RLS and
grants, and drops only what it created.
