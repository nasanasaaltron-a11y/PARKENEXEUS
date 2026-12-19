# PARKENEXEUS — QA Test Results

**STATUS: API REGRESSION SUITE PASSING**
**Latest result:** 59 tests, 59 passed, 0 failed, 0 skipped.

## Scope

The developer and independent QA suites cover:
- health response and demo/licensed data modes;
- public visibility requiring verified state, all authorization booleans, evidence, verified timestamp and non-demo status;
- demo inclusion only for literal `includeDemo=true`, forced demo labels and non-disclosure of hidden records;
- identical 404 for unverified and unknown IDs, no hidden-record field leakage and no personal-data fields/values;
- bbox parsing, geographic bounds, inclusive filtering, locality length and matching, limit boundaries and metadata;
- stale/unknown availability never exposing a current free-space count;
- HTTP routing, error envelopes, 405/OPTIONS behavior, CORS and malformed request handling.

## Results

Latest Vercel build for commit `d94afbae15d04d0e5ad4100526a6ee5f56a56f5a` executed the root `npm run test` gate:

- tests: **59**
- pass: **59**
- fail: **0**
- skipped: **0**

The frontend commit `997cec8` separately passed Vercel production compilation, lint/type validation and static route generation. The latest API hardening commit is being built again with the same gate.

## Remaining unverified

- Authenticated browser-level smoke test of the SSO-protected preview.
- Live licensed-data ingestion; `backend/data/facilities.json` is intentionally empty.
- Production deployment and production endpoint smoke test.
- Frontend-specific independent reviewer pass. API adversarial QA is complete, but that does not replace UI review.
