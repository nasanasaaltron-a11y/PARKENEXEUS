# PARKENEXEUS — Backend Work Package (code-ready)

**STATUS: PLANNED — NOT IMPLEMENTED.** The five OpenCode agents could not run in Sprint 01 (free usage limit). This is the exact implementation spec so a developer agent can execute it without further design work.

## Verified environment

- Node v24.22.1, npm 11.19.1 (verified on this machine).
- Frontend (ChatGPT-owned) at repo root: Next.js 15.5.9 / React 19.1.1 / TS 5.8.3, CI = install → lint → build (from `origin/orchestration/phase-1-plan`).
- Session root is not a git repo, so OpenCode worktrees are unavailable; use strict file ownership in one branch.

## Ownership refinement (documented decision)

Frontend owns root `package.json`, `app/**`, `next.config.ts`, `tsconfig.json`, `eslint.config.mjs`, `.github/**`. The backend lives under `api/` so the two never collide:

```
api/package.json                  { "type": "module", "scripts": { "start": "node src/server.js", "test": "node --test" } }  (zero dependencies)
api/src/server.js                 http.createServer, PORT env (default 3000; use 3001 beside Next dev), CORS headers
api/src/app.js                    createApp({ store }) -> request handler (exported for tests)
api/src/store.js                  load data/*.json, queryFacilities(filter), getFacility(id)
api/src/validate.js               parseBbox, parseLimit, parseLocality, parseIncludeDemo -> {ok,value}|{ok:false,code}
api/data/facilities.json          []  (licensed real records; stays empty until a source is verified)
api/data/facilities.demo.json      synthetic fixtures: isDemo:true, verification.state:"demo", "[DEMO DATA]" displayName, mixed availability known/unknown/stale
api/tests/api/health.test.js
api/tests/api/facilities-list.test.js
api/tests/api/facilities-detail.test.js
api/tests/api/validation.test.js
```

## Contract (must match docs/API_CONTRACT.md and docs/FRONTEND_INTEGRATION.md)

- `GET /health` → `200 {status:"ok",service:"parkenexeus-api",version:"0.1.0",timestamp,dataMode:"demo"|"licensed"}`
- `GET /facilities?bbox=&locality=&limit=&includeDemo=true` → `200 {items,meta:{total,returned,generatedAt,demoIncluded}}`
- `GET /facilities/:id` → `200 Facility` | `404 {error:{code:"NOT_FOUND",message:"Facility not found"}}`
- Invalid params → `400 {error:{code:"INVALID_BBOX"|"INVALID_LIMIT",message}}`; non-GET → `405`; unexpected → `500 {error:{code:"INTERNAL",message}}` (no stack traces).
- bbox: 4 finite numbers, lon −180..180, lat −90..90, min ≤ max. limit: integer 1–200, default 50. locality: ≤100 chars, case-insensitive substring.
- **Public visibility rule (fail closed):** public list includes a record only if `verification.state === "verified" && isDemo === false`. Demo records only with `includeDemo=true`, always labelled. Detail endpoint returns demo records (they are labelled) but never discloses unverified records' existence (404).

## Tests to write (node:test, no network)

1. `/health` returns 200 with required fields.
2. Public list excludes demo and unverified records.
3. `includeDemo=true` includes demo records, each with `isDemo:true` and `[DEMO DATA]` prefix; `meta.demoIncluded===true`.
4. Valid bbox filters correctly (inside/outside fixture coordinates).
5. Invalid bbox (wrong arity, NaN, min>max, out of range) → 400 `INVALID_BBOX`.
6. Invalid limit (`0`, `201`, `abc`) → 400 `INVALID_LIMIT`.
7. Detail of existing facility → 200; unknown id → 404 `NOT_FOUND`.
8. Unknown/stale availability never carries a current `spacesFree` display guarantee (fields present, state correct).
9. Every record includes `source.attribution`, `source.retrievedAt`, `disclaimer`.
10. No personal-data fields exist in responses.

## Acceptance criteria

- `cd api; npm test` passes with real output (pass/fail/skip counts recorded).
- `PORT=3001 npm start` then `curl http://localhost:3001/health` and `/facilities` return the contract shapes.
- `git status` shows only intended files; `main` untouched.
- No dependency installed; no secret committed; demo data obviously synthetic.

## Blocked by

Agent model capacity (owner must connect a provider/subscribe/switch models) and the git push permission issue for remote sync.
