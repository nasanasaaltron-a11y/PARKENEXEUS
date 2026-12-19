# PARKENEXEUS - QA Test Results

**STATUS: VERIFIED (API behaviors tested by the independent QA suite)**
Frontend integration and the licensed-data path remain unverified (see Remaining unverified).

- Date: 2026-12-19
- Branch: `feature/mvp-foundation`, HEAD `affe5f8` ("docs: update task register with verified API delivery and in-progress QA/review"), working tree clean before QA work.
  The QA brief referenced commit `69bda44`; HEAD is one docs-only commit later.
- Environment: Windows (win32), Node v24.22.1, npm 11.19.1, PowerShell.
  Tests mount `createApp({ store })` on `127.0.0.1` ephemeral ports; no external network, no real credentials or databases.

## Scope

Tested (independently of the developer's own tests):

- `GET /health` shape and `dataMode` (`demo` with no licensed records, `licensed` when a verified licensed record is loaded).
- `GET /facilities`: public visibility rule (verified + all authorization booleans + evidence + verifiedAt + `isDemo:false`), demo inclusion only for literal `includeDemo=true`, `[DEMO DATA]` labelling, bbox validation and inclusive boundary filtering, limit validation and default 50, locality matching, `meta` counts, `spacesFree` only when `availability.state === "known"`.
- `GET /facilities/:id`: verified/demo detail, identical 404 for unverified vs unknown ids, no field leakage in 404s, malformed percent-encoding.
- Routing: unknown routes 404, POST/PUT/DELETE 405, OPTIONS 204, CORS headers (`http://localhost:3000`, `Vary: Origin`, no credentials header) on 200/400/404/405.
- Disclosure: no hidden-record fields in responses, no personal-data keys or values in list/detail output.

Not tested: the ChatGPT-owned Next.js frontend (not present in this repository), real licensed parking data (`api/data/facilities.json` is `[]`), deployment.

## Commands and real results

1. Developer suite before QA additions - `cd api; npm test`:
   26 passed, 0 failed, 0 skipped (26 tests).
2. Independent QA suite - `cd api; node --test tests/qa`:
   FAILED TO START on this Node build: `Error: Cannot find module 'E:\JUNCTION 2027 HACKTHON\PARKENEXEUS\api\tests\qa'` (`MODULE_NOT_FOUND`).
   Node v24.22.1 here resolves a positional directory argument as a module instead of traversing it
   (`node --test tests` behaves the same way). This is a runner-invocation issue, not a test failure.
   Same QA files executed with the glob form - `cd api; node --test "tests/qa/*.test.js"`:
   **27 passed, 0 failed, 0 skipped.**
3. Full suite after QA additions - `cd api; npm test` (bare `node --test` auto-discovers `tests/api` and `tests/qa`):
   **53 passed, 0 failed, 0 skipped.**

## Independent QA files (`api/tests/qa/`)

- `helpers.js` - self-contained harness and fixtures; shares nothing with `tests/api`.
- `visibility.test.js` (5 tests) - each missing authorization boolean excludes a "verified" record; missing evidence/verifiedAt/state/isDemo also fail closed; literal `includeDemo=true`; forged unprefixed display names are relabelled; `spacesFree` hidden unless `known`.
- `validation-params.test.js` (8 tests) - bbox min>max, NaN/Infinity/malformed arity, exact -180/-90/180/90 acceptance and just-outside rejection, inclusive corner filtering, limit `abc`/`0`/`201` rejected and `1`/`200` accepted, default limit 50 with `total` before limit, case-insensitive locality, >100-char locality never silently ignored.
- `routing-http.test.js` (7 tests) - unknown routes, 405 on POST/PUT/DELETE for all route families, CORS + no credentials header on 200/400/404/405, OPTIONS preflight, JSON content type and `meta` shape, health `dataMode` in both modes.
- `disclosure.test.js` (7 tests) - unverified id 404 byte-identical to unknown id, no hidden-record fields in 404 or list, no personal-data keys/values in list/detail, labelled demo detail, verified detail, malformed percent-encoding.

## Findings

No contract violations found in the tested behavior.

Observations (low severity, documented behavior of input parsing):

1. `?bbox=` (empty) is treated as absent and returns 200 unfiltered. The contract grants "empty/absent = no filter" only for `locality`; a strict reading of the bbox row ("Otherwise `400 INVALID_BBOX`") would reject it. Evidence: `parseBbox('')` returns `{ ok: true, value: null }`.
2. `?limit=` (empty) falls back to the default 50 instead of `INVALID_LIMIT`. Evidence: `parseLimit('')` returns `{ ok: true, value: 50 }`.
3. `locality` longer than 100 chars is accepted and matched literally rather than rejected. The contract says "max 100 chars" but defines no locality error code. The QA test asserts the filter is never silently dropped (it passes: no items are returned).
4. `parseBbox` uses JavaScript `Number()`, so numeric literal forms such as hex are accepted (`0x10,0,0x20,1` parses as 16,0,32,1).

None of these affect the safety-critical visibility or availability rules.

## Skips

None.

## Remaining unverified

- Frontend integration: the Next.js app is not in this repository; API-to-UI behavior (unknown-availability rendering, demo banner, attribution/disclaimer display) cannot be verified here.
- Licensed-data behavior: `api/data/facilities.json` is `[]`; `dataMode: "licensed"` was only exercised with an injected fixture, not a real licensed source.
- Live-server smoke test (`PORT=3001 npm start` + curl) was not run in this QA pass.
- `500 INTERNAL` / no-stack-trace path is covered by the developer suite (passed), but was not duplicated in the QA suite.
