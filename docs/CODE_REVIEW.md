# PARKENEXEUS — Independent Code Review: API delivery (40d38de..69bda44)

VERDICT: APPROVE
SUMMARY: The zero-dependency API in `api/` conforms to the agreed contract for endpoints, shapes, CORS, error envelopes, demo labelling and fail-closed public visibility, and the full suite passes 26/26 with no network. Only minor and nit findings remain (locality length not enforced, fail-soft provenance normalisation, stale doc status headers, default bind address, test-coverage gaps); nothing blocks local frontend integration, and public/production release remains out of scope because the frontend and any licensed data are absent.

- Reviewer: independent (did not write this code)
- Scope: commit `69bda44` (API implementation + SETUP/DEMO_FIXTURES docs) on `feature/mvp-foundation`
- HEAD note: while reviewing, HEAD advanced from `69bda44` to `affe5f8` (docs/TASKS.md only). `git diff --stat 69bda44 -- api/` is empty, so the reviewed API code is unchanged.
- Reference documents: `docs/API_CONTRACT.md`, `docs/DATA_MODEL.md`, `docs/DATA_AUTHORIZATION_POLICY.md`, `docs/BACKEND_WORK_PACKAGE.md`, `docs/FRONTEND_INTEGRATION.md`
- Evidence labels used below: **VERIFIED** = executed and observed; **INSPECTED** = source/document evidence read but not executed; **UNVERIFIED** = not checkable in this environment.

## BLOCKING

None.

## CRITICAL

None.

## MAJOR

None.

## MINOR

1. **`locality` length limit is not enforced.**
   - Where: `api/src/validate.js:55-61` (`parseLocality` accepts any length).
   - Contract: `docs/API_CONTRACT.md:47` says "max 100 chars".
   - Evidence (INSPECTED): the parser trims and returns the text; no length check exists. The code comment argues no error code is defined for locality. Behaviour is safe (substring match only, no injection), but it is a contract deviation.
   - Fix: decide the contract behaviour for >100 chars (e.g. `400 INVALID_LOCALITY`, or truncate/ignore) and implement it in `parseLocality`; add a test.

2. **Provenance normalisation is fail-soft for future licensed records.**
   - Where: `api/src/store.js:116-125` (`normalizeSource`: `url` and `retrievedAt` fall back to `''`, `attribution` to `'Unknown attribution'`), `api/src/store.js:83-88` (evidence entries without `reference` become `''`), `api/src/store.js:64-77` (`isVerifiedPublic` only requires `evidence.length > 0`).
   - Contract: `docs/DATA_MODEL.md:31-35` requires source name/url/attribution/retrievedAt; `docs/API_CONTRACT.md:12` requires ISO 8601 timestamps; `docs/DATA_AUTHORIZATION_POLICY.md:10` requires evidence that points at a real document.
   - Evidence (INSPECTED): a verified record with missing `source.retrievedAt` or `evidence: [{type:'x'}]` would still be published, with `retrievedAt: ""` and an empty evidence reference. Currently no exposure because `api/data/facilities.json` is `[]` (VERIFIED by reading the file).
   - Fix: treat missing/invalid provenance as a data error and exclude the record (fail closed), or at minimum require non-empty `evidence[].reference` and a parseable `retrievedAt` for verified records; add unit tests.

3. **Status documentation is stale after implementation.**
   - Where: `docs/API_CONTRACT.md:3-4` ("not yet implemented", "No server code exists yet"), `docs/FRONTEND_INTEGRATION.md:3` ("backend not yet implemented"), `docs/DATA_MODEL.md:3,59` ("not yet implemented", demo file "not yet created"), `docs/BACKEND_WORK_PACKAGE.md:3` ("PLANNED — NOT IMPLEMENTED"), `docs/PROJECT_STATUS.md:3,26,33-34` ("BLOCKED", "Zero application code... produced", "No API implementation"), `docs/SPRINT_02_HANDOFF.md:52` ("none yet").
   - Evidence (VERIFIED): commit `69bda44` delivered the API, fixtures and 26 passing tests; these headers still deny it. `TASKS.md` was updated in `affe5f8`, but the documents above were not.
   - Impact: a future engineer or the CTO could believe no API exists; violates the "truthful project state" rule.
   - Fix: docs-only commit updating the status headers (no code change needed).

4. **Server binds all network interfaces by default.**
   - Where: `api/src/server.js:21` (`server.listen(port, ...)` with no host).
   - Evidence (VERIFIED): the live server was reachable on `localhost`; Node's default when host is omitted is the unspecified address (`0.0.0.0`/`::`), so it is also reachable from the LAN.
   - Impact: the no-auth read-only API (demo data only today) is exposed beyond localhost; CORS is not access control for non-browser clients. Low impact for an MVP, worth hardening.
   - Fix: default to `127.0.0.1` or make `HOST` configurable and document it in `docs/SETUP.md`.

5. **Test-coverage gaps around the visibility rule and its variants.**
   - Where: `api/tests/api/facilities-list.test.js:12-40`, `api/tests/api/health.test.js:22`, `api/tests/api/http-behavior.test.js:6-31`.
   - Evidence (INSPECTED, then checked manually by the reviewer):
     - no test places an `isDemo: true` record in the `facilities` array and asserts it is excluded from the public list (only the `state`/authorization half of the rule is tested);
     - no test for a verified record with empty `evidence` or null `verifiedAt` (reviewer probed `createStore` manually: both excluded);
     - `dataMode: "licensed"` is not tested (reviewer probed manually: returns `"licensed"` with a verified record);
     - CORS headers are not asserted on `405`/`500` responses (reviewer observed them on a live `405`; the code path sets headers before dispatch);
     - `locality` >100 chars, `limit` truncation with >200 matches, and `meta.demoIncluded === true` with zero demo records are untested.
   - Fix: add the missing cases to the existing node:test files; keep the no-network harness.

## NIT

1. **Malformed request target returns 500 instead of 400.** `api/src/app.js:99` (`new URL(req.url, ...)`) throws for e.g. `GET http://[ HTTP/1.1`, and `api/src/app.js:139-148` maps it to `500 INTERNAL`. Evidence (VERIFIED via raw socket): `HTTP/1.1 500 Internal Server Error`. No internals leak. Fix: catch URL parse errors and return a 400 (or `NOT_FOUND`).
2. **`meta.demoIncluded` means "demo requested", not "demo returned".** `api/src/store.js:206` sets it to `includeDemo === true`; with `includeDemo=true` and no demo records it is still `true` and the frontend shows the demo banner (`docs/FRONTEND_INTEGRATION.md:9` defines it that way). Note only; current semantics match the frontend contract.
3. **`known` availability can carry `spacesFree: null`.** `api/src/store.js:104-109` keeps `state: "known"` when the raw `spacesFree` is missing/non-integer. The frontend keys the number off `state === "known"` (`docs/FRONTEND_INTEGRATION.md:95`). Suggest downgrading to `unknown` when no integer is present.
4. **Demo record with `verification.state: "verified"` is echoed as verified.** `api/src/store.js:90-99` preserves the enum while `api/src/store.js:131-134` correctly labels it `[DEMO DATA]`. Fixtures do not do this; hardening: force `state: "demo"` when `isDemo` is true.
5. **Lenient numeric parsing.** `api/src/validate.js:26-30` accepts `0x10`/`1e2` as bbox numbers via `Number()`; `api/src/validate.js:46-48` accepts `limit=007`. Contract says "finite numbers"/integer; lenient but harmless.
6. **Demo coordinates are real city centres.** `api/data/facilities.demo.json:8-9,80-81,116-117` (Berlin, Munich, San Francisco). Names/operators/addresses are synthetic, every record is `[DEMO DATA]` labelled with a synthetic disclaimer, and `docs/DEMO_FIXTURES.md:23` discloses it. No policy violation; consider offsetting coordinates if confusion matters.

## Verified claims (checklist)

| # | Claim | Status | Evidence |
| --- | --- | --- | --- |
| 1 | Endpoints, shapes, key sets, error/status codes match the contract | VERIFIED | `npm test` (26/26); live `curl` of `/health`, `/facilities`, `/facilities/:id`, 400/404/405 paths; response keys match `docs/FRONTEND_INTEGRATION.md:31-62` |
| 1 | CORS: `Allow-Origin http://localhost:3000`, methods `GET, OPTIONS`, `Vary: Origin`, no credentials header, `OPTIONS` 204 | VERIFIED | Live headers on 200/204/400/404/405; `api/src/app.js:8-13,88-92`; test `http-behavior.test.js:6-31` |
| 2 | Public list only `verification.state === "verified" && isDemo === false` | VERIFIED | `api/src/store.js:64-77,185-194`; test `facilities-list.test.js:12-40`; manual probe |
| 2 | Verified records missing sourceRight / operatorAuthorization / conditionsVerified / evidence / verifiedAt are excluded | VERIFIED | Manual probe: `no-evidence list: 0`, `no-verifiedAt list: 0`; operatorAuthorization case covered by test |
| 2 | Detail 404 is identical for unverified and unknown ids | VERIFIED | `api/src/store.js:211-225`; `facilities-detail.test.js:36-48`; live `{"error":{"code":"NOT_FOUND","message":"Facility not found"}}` |
| 3 | `[DEMO DATA]` enforced server-side, `meta.demoIncluded` correct, fixtures not real facilities | VERIFIED / INSPECTED | 5 demo items all prefixed (live); `demoDisplayName` `store.js:131-134`; test `facilities-list.test.js:271-281`; fixtures read in full — synthetic names/operators, no real permissions or legal status (coordinates NIT above) |
| 4 | bbox arity/ranges/min<=max, limit 1..200 integer, generic 500 | VERIFIED | `validate.js:18-53`; tests `validation.test.js:11-67`, `http-behavior.test.js:57-79`; live 400s |
| 4 | No prototype pollution / header injection; no internals in 500 | INSPECTED / VERIFIED | No user-controlled object keys or header values (`app.js:136-138`, `store.js` explicit allowlist); 500 body is the constant envelope |
| 5 | `spacesFree` null unless state known; provenance present; no personal data; no secrets; no dependencies/lockfile/node_modules | VERIFIED | `store.js:102-114`; live `stale/unknown spacesFree: [null,null,null]`; attribution/retrievedAt/disclaimer test; key allowlist test; `api/package.json` has no deps; `git ls-tree` has no lockfile/node_modules; secret grep clean |
| 6 | Tests are real, no network, cover visibility and error paths | VERIFIED (with gaps) | 26 pass / 0 fail / 0 skip; harness binds `127.0.0.1` ephemeral port (`helpers.js:136-144`); gaps listed as MINOR 5 |
| 7 | `api/` separate from the Next.js frontend; root package.json, `app/**`, config untouched | VERIFIED | `git diff --name-only 40d38de..69bda44` lists only `api/**` and two docs; no root frontend files exist in this branch |
| 8 | Tests run by the reviewer | VERIFIED | See TESTS below |

## TESTS

Commands run by the reviewer on this machine (Node v24.22.1, npm 11.19.1, Windows):

- `cd api; npm test` → **26 tests, 26 pass, 0 fail, 0 skipped, 0 todo** (duration ~1030 ms). All names listed in the run output; no retries.
- `$env:PORT=3187; node src/server.js` (background) → startup line `PARKENEXEUS API listening on http://localhost:3187 (dataMode: demo)`; then:
  - `curl.exe -s -i http://localhost:3187/health` → `200`, CORS headers exact, no credentials header, body `{"status":"ok","service":"parkenexeus-api","version":"0.1.0",...,"dataMode":"demo"}`
  - `curl.exe -s "http://localhost:3187/facilities?includeDemo=true&bbox=13.0,52.0,13.8,52.8&limit=2"` → `200`, `meta.total: 3`, `meta.returned: 2`, `demoIncluded: true`, all items labelled
  - `curl.exe ... /facilities?limit=999` → `400`
  - Server process stopped afterwards; port released (verified).
- In-process probe of `api/src/store.js` with synthetic records → `dataMode` = `licensed` with a verified record; empty-evidence and null-verifiedAt records excluded; demo record in `facilities.json` hidden from list/detail; non-demo record in the demo file hidden; real loaded store: public 0, demo 5.
- Raw socket `GET http://[ HTTP/1.1` → `HTTP/1.1 500 Internal Server Error` (NIT 1).

Test gaps: see MINOR 5. No tests were weakened or skipped; no test depends on external network or wall-clock values.

## Integration readiness

- **Ready for local frontend integration (demo scope):** base URL `http://localhost:3001` beside the Next dev server (`docs/SETUP.md:33-43`), contract shapes and CORS match `docs/FRONTEND_INTEGRATION.md`, demo mode is explicit and server-labelled.
- **Not ready for public/production release:** no licensed data, no frontend on this branch, no auth/rate-limiting/TLS/monitoring (out of MVP scope), no legal sign-off (`docs/DATA_AUTHORIZATION_POLICY.md:43-45`).
- The frontend must still implement the typed client, the UI states table, and the demo banner; no write endpoints exist.

## UNVERIFIED

- **Frontend absent:** the ChatGPT-owned Next.js app is not on this branch (it lives on remote branches), so no UI, typed adapter, build, lint or browser-level CORS check was possible. HTTP-level CORS headers were verified, not actual browser behaviour.
- **Licensed data absent:** `api/data/facilities.json` is `[]`; no real source, no `dataMode: "licensed"` response over real data (only a synthetic in-process probe), no source-terms review.
- **Production not assessed:** no deployment, load/performance or soak testing, no monitoring/operability review beyond startup logging, no security review of a public deployment, no legal/privacy sign-off.
- **Real-world data correctness:** not applicable yet; no real facility data exists to be correct or incorrect.
