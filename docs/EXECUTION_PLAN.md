# PARKENEXEUS — Execution Plan

**Status:** Working plan for team review. No production architecture choice is silently finalized here.
**Repository:** `nasanasaaltron-a11y/PARKENEXEUS`
**Working branch:** `orchestration/phase-1-plan`
**Baseline:** `agent/bootstrap` (PR #1 remains open; nothing merged to `main`).

## Product boundary

PARKENEXEUS discovers and manages **authorized** underutilized parking. Empty-looking road space is not presumed legal parking. A listing is discoverable as verified only after a human reviewer approves authorization evidence and access conditions.

The first usable vertical slice is:
1. Owner/operator submits a parking facility and evidence.
2. Admin/verifier reviews and approves/rejects it with an audit record.
3. Driver searches approved facilities in map/list view and filters by basic suitability.
4. Driver sees entrance, rules, hours, pricing and an availability state with source/freshness.
5. Operators can manually update availability. No live sensor/AI claim in this slice.

## Ownership

- **ChatGPT:** owns all frontend implementation (`app/**`, `components/**`, `public/**`, styles, frontend tests), UI/API integration and final technical integration.
- **OpenCode Agent 1:** backend/API.
- **OpenCode Agent 2:** database/schema/migrations.
- **OpenCode Agent 3:** map provider evaluation and adapter.
- **OpenCode Agent 4:** QA, security and accessibility.
- **OpenCode Agent 5:** Windows-first developer experience, CI and setup documentation.
- **Human owner:** product decisions and explicit production/release approval.

## Delivery sequence

### Phase 0 — Align and scaffold
- Confirm Windows developer workflow and installed OpenCode version/capabilities.
- Review PR #1 and merge only after review/CI.
- Select runtime and architecture through ADRs.
- Create agent worktrees/branches with non-overlapping ownership.

### Phase 1 — First vertical slice (priority)
- Database schema/migrations and deterministic seed fixtures.
- API contracts and server-side authorization.
- Owner submission and admin verification workflow.
- Driver discovery list/map shell with filters and facility details.
- Manual availability updates and stale/unknown semantics.
- Unit/integration/e2e checks and local setup guide.

### Phase 2 — Pilot hardening
- Field validation of legal authorization evidence and entrance data.
- Report/resolve workflow, audit coverage, rate limits and monitoring.
- Accessibility, mobile responsiveness, low-bandwidth behavior.
- Deploy preview and validate with synthetic data; do not publish unverified spaces.

### Phase 3 — Optional integrations
- IoT ingestion and device identity only after a real device pilot.
- CV occupancy adapter only after dataset provenance and accuracy evaluation.
- Municipal aggregate analytics with privacy thresholds.

## Architecture decision gates

Do not install all proposed technologies from the architecture document at once. Before implementation, record ADRs for:
- API/runtime boundary (Next.js server routes vs separate FastAPI service).
- Database hosting and Postgres/PostGIS strategy.
- Authentication and role model.
- Map rendering/provider, geocoding/routing and attribution/licensing.
- Evidence file storage and access control.
- Deployment topology and environment separation.

Recommended evaluation criteria: free-tier practicality, Windows setup simplicity, PostGIS support, operational burden, portability, security, cost and ability to test locally. Prefer the smallest stack that meets the first slice.

## Repository and branch policy

- `main`: protected release branch; do not push experimental work directly.
- `agent/bootstrap`: documentation/bootstrap PR #1; review before merge.
- `orchestration/phase-1-plan`: this execution plan and agent task briefs.
- Each OpenCode agent works in its own worktree/branch. Suggested branches:
  - `feat/api-facilities`
  - `feat/db-postgis-schema`
  - `feat/maps-discovery`
  - `test/vertical-slice-qa`
  - `chore/devex-ci-docs`
- Agents must not push to one another's branches or modify files outside their ownership without coordination.
- Integrator reviews diffs, runs checks, resolves conflicts and opens/updates PRs.
- No secrets in prompts, commits, logs or screenshots.

## Acceptance gates

- Authorization state is enforced on the server, not only hidden in UI.
- Pending/rejected/suspended/expired facilities never appear as verified driver results.
- Every availability value has source and timestamps; stale/conflicting observations resolve to Unknown.
- Search uses bounded spatial queries and validates coordinates/radius.
- Role checks are tested for both allowed and denied paths.
- Evidence files are private; only authorized reviewers can access them.
- Migrations and seed data run from a clean checkout.
- Lint, typecheck, unit, integration and production build pass.
- README explains exact Windows setup and environment variables.
- No fake production data, API keys or claims of live hardware integration.

## Immediate next actions

1. User starts OpenCode in the local repository and checks the five-agent orchestration support.
2. ChatGPT owns frontend implementation; OpenCode agents use the role briefs in docs/OPENCODE_AGENT_BRIEFS.md and create isolated worktrees.
3. Run parallel **read-only design tasks first**; agents report proposed file changes and dependencies.
4. Approve ADRs, then let implementation agents build the first vertical slice.
5. ChatGPT reviews repository diffs/PRs, checks CI and Vercel previews.

## Explicit non-goals for the first slice

Payments, reservations, enforcement, face recognition, automated legal approval, live CCTV processing, real-time IoT occupancy and municipal prediction are out of scope until requirements, approvals and field evidence exist.
