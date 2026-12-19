# OpenCode — Five-Agent Task Briefs

These are independent role prompts for the PARKENEXEUS first vertical slice. Run agents in separate worktrees. The architect/integrator coordinates interfaces and merges. Do not let all agents edit the same files.

## Shared context for every agent

You are contributing to PARKENEXEUS, a platform to discover and manage **authorized** hidden/underutilized parking in Nagpur. Legal authorization and public access must be human-verified. Occupancy signals never prove legality. No face recognition. No fake live availability. The repository is an early Next.js + TypeScript scaffold with product docs; proposed FastAPI/PostGIS/MapLibre choices are not yet accepted ADRs.

Before coding:
1. Read README.md, docs/PRODUCT_REQUIREMENTS.md, docs/ARCHITECTURE.md and docs/EXECUTION_PLAN.md.
2. Inspect the actual repository; do not assume files or installed packages.
3. Report assumptions, proposed files, dependency additions and integration contracts.
4. Do not edit files outside your assigned ownership.
5. Do not commit secrets or use real personal/location data.
6. If a key architecture choice is unresolved, propose options and stop before building against an incompatible assumption.

Definition of done: implementation, tests, docs, lint/typecheck/build evidence, and a concise report of changed files, commands run, failures and remaining risks. Never claim a command passed unless you ran it.

---

## Agent 1 — Frontend/UI Engineer

**Branch:** `feat/ui-driver-shell`
**Owns:** `app/**`, `components/**`, `public/**`, frontend-specific styles and tests only.

Build the driver-facing responsive discovery experience for the first vertical slice:
- accessible desktop/mobile layout with map/list split view;
- search input and basic filters (distance, price range, vehicle compatibility, verified status);
- facility cards and detail panel/page showing entrance, hours, restrictions, pricing, verification status and availability freshness;
- loading, empty, error and unknown/stale states;
- no invented real listings; use clearly labeled synthetic fixtures until API is connected.

Do not implement backend authorization or create a second source of truth. Define typed frontend interfaces and coordinate them with Agent 2/3. Use map placeholder only until Agent 4's provider decision is accepted. Preserve current brand direction but improve accessibility, keyboard navigation and responsive behavior.

Acceptance: keyboard usable, semantic labels, responsive, no fake live claims, component tests where practical, lint/typecheck/build pass.

## Agent 2 — Backend/API Engineer

**Branch:** `feat/api-facilities`
**Owns:** `services/api/**` (or the agreed API location), API contract docs and API tests only.

Design/implement the first API slice after confirming the API runtime ADR:
- facility submission and read endpoints;
- verification decision endpoint with reviewer identity, reason and timestamp;
- driver discovery endpoint returning approved facilities only;
- manual availability update endpoint with source and observed/received timestamps;
- server-side role checks and request validation;
- consistent error envelope, pagination and bounded spatial search;
- OpenAPI documentation.

Pending/rejected/suspended/expired facilities must never leak into public discovery. Never trust a role supplied by the client. Add tests for forbidden access and invalid data. Do not add payments, booking or CV/IoT ingestion in this phase.

## Agent 3 — Database Engineer

**Branch:** `feat/db-postgis-schema`
**Owns:** `database/**`, migration tooling and schema documentation only.

Propose and implement a minimal relational model for:
- users/role references;
- facilities and separate entrances;
- private authorization-evidence metadata (not public file URLs);
- verification reviews/audit events;
- availability observations with source, quality, observed_at and received_at;
- optional operator reports if needed by the first slice.

Use PostGIS geometry and spatial indexes if the database ADR confirms it. Add constraints/enums or lookup tables for lifecycle states, indexes, migration rollback strategy and deterministic synthetic seed fixtures. Do not store raw CCTV footage or secrets in the database. Document evidence storage boundary and retention questions. Coordinate exact field names/contracts with Agent 2 before finalizing.

## Agent 4 — Maps & Parking Discovery Engineer

**Branch:** `feat/maps-discovery`
**Owns:** `packages/maps/**` or an agreed map adapter module, map-specific tests/docs only.

Evaluate and propose a map approach (MapLibre/OSM-compatible sources or alternatives) using current terms, attribution, geocoding/routing limits and free-tier constraints. Do not assume a tile server or routing API is free/unlimited. Produce an adapter contract that accepts approved facilities and entrance coordinates, supports marker/list selection and bounded search, and degrades gracefully when map tiles/network fail.

Coordinate with Agent 1 on props/events and Agent 2 on spatial query shape. Do not invent real parking coordinates or mark unverified places as legal. Use synthetic fixture coordinates clearly labeled as demo data.

## Agent 5 — QA, Security & Integration Engineer

**Branch:** `test/vertical-slice-qa`
**Owns:** `tests/**`, security/test documentation and CI changes only (coordinate before touching shared workflow files).

Start with a read-only audit and create a risk-based test plan. Then add tests for:
- verification lifecycle and public visibility;
- role authorization and IDOR attempts;
- stale/conflicting availability => Unknown;
- input validation, coordinate/radius bounds and pagination;
- private evidence access;
- keyboard/accessibility smoke checks and responsive breakpoints;
- API/UI integration and clean-install build.

Review dependencies for known risks and license compatibility. Never weaken tests to make a build green. Report blockers with exact reproduction steps. Coordinate CI changes with integrator.

---

## Architect / Integrator (ChatGPT + human owner)

- Owns architecture decisions, cross-agent contracts, integration, PR review, CI/Vercel and release gates.
- Does not blindly accept agent code. Review diffs and tests.
- Keep each feature behind a coherent PR.
- Do not merge PR #1 or deploy a new production release without explicit owner approval.
- Prefer one vertical slice that works end-to-end over five disconnected demos.
