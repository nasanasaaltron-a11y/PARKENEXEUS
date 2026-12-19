# PARKENEXEUS — Roadmap (PROPOSED, NOT OWNER-APPROVED)

Nothing here is committed until Gate G0 passes. Exit criteria are acceptance checks, not intentions.

## Milestone 0 — Source-of-truth and authorization (BLOCKED)

Exit criteria:
- Owner approves/corrects `docs/PRODUCT_REQUIREMENTS.md`, `docs/ARCHITECTURE.md`, `docs/EXECUTION_PLAN.md`, `docs/OPENCODE_AGENT_BRIEFS.md`.
- Owner resolves the meaning of "authorized" (data-use right vs operator authorization vs end-user authorization).
- A specific data source and its exact licence/terms are verified and recorded.
- Legal/privacy gate sign-off is recorded.

Current state: BLOCKED. Research is PARTIAL (websearch HTTP 402; no specific source terms verified).

## Milestone 1 — Isolated workspace setup (BLOCKED)

Exit criteria:
- Session root is a git repo (or equivalent) and `worktree_create` succeeds.
- Five worktrees exist with the pairwise-disjoint ownership from `docs/OPENCODE_AGENT_BRIEFS.md`.
- An artifact-promotion mechanism between isolated workspaces is owner-approved.

Current state: BLOCKED. `worktree_create` returned `Error: Unable to create worktree`; parent directory is not a git repo.

## Milestone 2 — Vertical slice (BLOCKED)

Exit criteria:
- Read-only discovery list, manual area filter, facility detail, provenance/disclaimer, minimal client, health check (all currently ASSUMPTIONS).
- No personal data, no device geolocation, no accounts, no payments, no scraping.
- Tests pass with real evidence; independent review completed; no push/merge/deploy.

Current state: NOT STARTED. No implementation exists.

## Milestone 3 — Production readiness (NOT AUTHORIZED)

Exit criteria: owner-approved deployment plan, security audit, legal/privacy approval, operational runbook. Explicitly out of scope for this increment.
