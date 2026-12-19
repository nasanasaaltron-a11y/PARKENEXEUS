# PARKENEXEUS — Task Register

Status legend: `BLOCKED` | `IN PROGRESS` | `PENDING` | `DONE`. A task is `DONE` only when its acceptance check passed with recorded evidence.

## Current state (verified 2026-12-19)

- Branch `feature/mvp-foundation` at `d94afbae15d04d0e5ad4100526a6ee5f56a56f5a`.
- PR #3 targets `main`; GitHub previously reported it clean/mergeable.
- Frontend preview build for `997cec8` is READY.
- Latest backend regression suite: **59 pass, 0 fail, 0 skipped**; Vercel build for the latest branch is being checked.
- Main remains untouched pending PR merge.

## Done

| ID | Task | Owner | Evidence |
|---|---|---|---|
| D1 | Read-only API vertical slice | Backend | `backend/src/**`; regression suite |
| D2 | Authorization-first data filtering | Backend/QA | Hidden records excluded; demo records opt-in and labelled |
| D3 | Independent adversarial API QA | Tester | `backend/tests/qa/**`; QA report |
| D4 | Responsive discovery frontend | ChatGPT | `app/page.tsx`, `app/globals.css` |
| D5 | Next.js API integration | ChatGPT | `app/api/**` |
| D6 | Vercel build gate includes API tests | ChatGPT | `vercel-build` runs tests before `next build` |
| D7 | Preview build, lint and type validation | ChatGPT | Vercel preview for `997cec8`: READY |
| D8 | API hardening and additional regression coverage | Backend/QA | `d94afba`; strict input validation and disclosure checks |
| D9 | Implementation docs and run instructions | ChatGPT | README and docs |

## In progress

| ID | Task | Owner | Acceptance |
|---|---|---|---|
| Q1 | Latest Vercel build verification | ChatGPT | Vercel preview for `065d073` READY; 59 tests, Next build, lint and type validation pass |
| Q2 | Browser/API smoke test on protected preview | Owner + ChatGPT | Confirm UI, health, demo listing and detail while authenticated |
| R1 | Frontend-specific independent review | Reviewer | Review frontend and API route integration; record findings |

## Pending / blocked

| ID | Item | Owner | Status |
|---|---|---|---|
| P1 | Licensed external parking data source | Owner + researcher | BLOCKED — source terms not verified |
| P2 | Operator authorization and conditions evidence | Owner + operators | BLOCKED — no verified real facilities |
| P3 | Merge PR #3 to `main` | Release | Pending latest build verification |
| P4 | Production deployment | Release | Pending merge and production smoke test |

## Out of scope

Payments, reservations, IoT sensors, CCTV, facial recognition, automated legal approval, enforcement, user accounts, geolocation, microservices and complex cloud infrastructure.
