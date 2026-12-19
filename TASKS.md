# PARKENEXEUS — Task Register

## Released to main

- Main commit: `dbc55d42360a85cae4a52cf05a76dc766fafd3e6`.
- PR #3 merged.
- Vercel production deployment: **READY**.
- API regression suite: **59 passed, 0 failed, 0 skipped**.
- Next.js production build, lint/type validation and static generation: passed.

## Done

| ID | Task | Evidence |
|---|---|---|
| D1 | Read-only backend API | `backend/src/**` |
| D2 | Authorization-first data filtering | Hidden/unverified records excluded; demo opt-in |
| D3 | Independent adversarial API QA | `backend/tests/qa/**`; 59 tests total pass |
| D4 | Responsive discovery frontend | `app/page.tsx`, `app/globals.css` |
| D5 | Same-origin Next.js API integration | `app/api/**` |
| D6 | Vercel build test gate | `npm run vercel-build` runs tests before Next build |
| D7 | Vercel Hobby function-limit fix | Standalone backend moved to `backend/` |
| D8 | Production deployment | Main commit deployed; state READY |
| D9 | Implementation documentation | README and `docs/**` |

## Remaining

| ID | Item | Owner | Status |
|---|---|---|---|
| Q1 | Authenticated production browser/API smoke test | Owner + ChatGPT | Pending; Vercel SSO protection enabled |
| R1 | Independent frontend/browser review | Reviewer | Pending |
| P1 | Licensed external parking-data source | Owner + researcher | Blocked; source terms not verified |
| P2 | Operator authorization and facility conditions | Owner + operators | Blocked; no real verified facilities |

## Product boundaries

No payments, reservations, IoT sensors, CCTV, facial recognition, enforcement, user accounts or geolocation. The map panel is schematic, not a navigation map. Demo fixtures are synthetic and labelled. Real public inventory stays empty until data-use rights, operator authorization and conditions are evidenced.
