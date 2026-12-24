# PARKENEXEUS — Roadmap (PROPOSED, NOT OWNER-APPROVED)

Nothing here is committed until Gate G0 passes. Exit criteria are acceptance checks, not intentions.
Updated 2026-12-23 for branch `feature/commercial-hardening` (base commit `3d882d7`).

## Milestone 0 — Source-of-truth and authorization (PARTIAL)

Exit criteria:
- Owner approves/corrects `docs/PRODUCT_REQUIREMENTS.md`, `docs/ARCHITECTURE.md`, `docs/EXECUTION_PLAN.md`, `docs/OPENCODE_AGENT_BRIEFS.md`.
- Owner resolves the meaning of "authorized" (data-use right vs operator authorization vs end-user authorization).
- A specific data source and its exact licence/terms are verified and recorded.
- Legal/privacy gate sign-off is recorded.

Current state: PARTIAL. Documents exist, but no owner approval is recorded and no external data source terms are verified.

## Milestone 1 — Isolated workspace setup (SATISFIED FOR THIS SESSION)

Exit criteria:
- Session root is a git repo.
- Isolated workspaces exist with pairwise-disjoint ownership.
- An artifact-promotion mechanism between isolated workspaces is owner-approved.

Current state: The project is a git repository and this branch (`feature/commercial-hardening`) is the active isolated workspace. Formal owner approval of the promotion mechanism is not recorded.

## Milestone 2 — Vertical slice (IMPLEMENTED ON FEATURE BRANCH, PARTIALLY VERIFIED)

Exit criteria:
- Read-only discovery list, manual area filter, facility detail, provenance/disclaimer, minimal client, health check.
- No personal data, no device geolocation, no accounts, no payments, no scraping.
- Tests pass with real evidence; independent review completed; no push/merge/deploy.

Current state: IMPLEMENTED on `feature/commercial-hardening` (discovery UI/API, PostgreSQL kernel, curator workflow, map/ingest, AI modules). Local evidence: 160 tests / 159 pass / 1 skip, lint, typecheck and build pass. Real-PostgreSQL execution, browser smoke testing and independent review remain outstanding.

## Milestone 3 — Production readiness (NOT AUTHORIZED)

Exit criteria: owner-approved deployment plan, security audit, legal/privacy approval, operational runbook. Explicitly out of scope for this increment.

Current state: NOT AUTHORIZED. No deployment is claimed for this branch.
