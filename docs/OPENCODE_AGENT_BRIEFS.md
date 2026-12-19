# OpenCode — Five-Agent Task Briefs

These are independent role prompts for the PARKENEXEUS first vertical slice. ChatGPT owns all frontend implementation and integration. OpenCode agents work in separate worktrees with non-overlapping ownership.

## Shared context for every agent

You are contributing to PARKENEXEUS, a platform to discover and manage **authorized** hidden/underutilized parking in Nagpur. Legal authorization and public access must be human-verified. Occupancy signals never prove legality. No face recognition. No fake live availability. The repository is an early Next.js + TypeScript scaffold with product docs; proposed FastAPI/PostGIS/MapLibre choices are not yet accepted ADRs.

Before coding:
1. Read README.md, docs/PRODUCT_REQUIREMENTS.md, docs/ARCHITECTURE.md and docs/EXECUTION_PLAN.md.
2. Inspect the actual repository; do not assume files or installed packages.
3. Report assumptions, proposed files, dependency additions and integration contracts.
4. Do not edit files outside your assigned ownership.
5. Do not commit secrets or use real personal/location data.
6. If a key architecture choice is unresolved, propose options and stop before building against an incompatible assumption.
7. Coordinate API/schema/map contracts with ChatGPT before freezing interfaces.

Definition of done: implementation, tests, docs, lint/typecheck/build evidence, and a concise report of changed files, commands run, failures and remaining risks. Never claim a command passed unless you ran it.

---

## ChatGPT — Frontend Owner & Integrator

**Owns:** `app/**`, `components/**`, `public/**`, frontend styles, frontend tests, UI architecture and final integration.

ChatGPT builds the complete product frontend: driver discovery, map/list experience, facility details, operator submission and availability workflows, admin verification screens, responsive design system, accessibility, loading/error/empty/unknown states and API integration. OpenCode agents must not edit frontend-owned paths unless explicitly coordinated. ChatGPT also reviews agent PRs and integrates contracts.

## Agent 1 — Backend/API Engineer

**Branch:** `feat/api-facilities`
**Owns:** `services/api/**` (or agreed API location), API contract docs and API tests only.

Design/implement the first API slice after confirming the API runtime ADR:
- facility submission and read endpoints;
- verification decision endpoint with reviewer identity, reason and timestamp;
- driver discovery endpoint returning approved facilities only;
- manual availability update endpoint with source and observed/received timestamps;
- server-side role checks and request validation;
- consistent error envelope, pagination and bounded spatial search;
- OpenAPI documentation.

Pending/rejected/suspended/expired facilities must never leak into public discovery. Never trust a role supplied by the client. Add tests for forbidden access and invalid data. Do not add payments, booking or CV/IoT ingestion in this phase. Send ChatGPT the proposed request/response contracts before finalizing.

## Agent 2 — Database Engineer

**Branch:** `feat/db-postgis-schema`
**Owns:** `database/**`, migration tooling and schema documentation only.

Propose and implement a minimal relational model for users/role references, facilities and separate entrances, private authorization-evidence metadata, verification reviews/audit events, and availability observations with source, quality, observed_at and received_at. Use PostGIS geometry and spatial indexes only if the database ADR confirms it. Add constraints, indexes, migration/rollback strategy and deterministic synthetic seed fixtures. Coordinate exact field names/contracts with Agent 1 before finalizing.

## Agent 3 — Maps & Parking Discovery Engineer

**Branch:** `feat/maps-discovery`
**Owns:** `packages/maps/**` or an agreed map adapter module, map-specific tests/docs only.

Evaluate MapLibre/OSM-compatible sources and alternatives using current terms, attribution, geocoding/routing limits and free-tier constraints. Produce a provider-neutral adapter contract that accepts approved facilities and entrance coordinates, supports marker/list selection and bounded search, and degrades gracefully when map tiles/network fail. Coordinate the adapter contract with ChatGPT. Do not invent real parking coordinates or mark unverified places as legal; use clearly labeled synthetic fixtures.

## Agent 4 — QA, Security & Accessibility Engineer

**Branch:** `test/vertical-slice-qa`
**Owns:** `tests/**`, security/test documentation and CI changes only (coordinate before touching shared workflow files).

Create a risk-based test plan and add tests for verification lifecycle/public visibility, role authorization and IDOR, stale/conflicting availability => Unknown, input validation, coordinate/radius bounds, pagination, private evidence access, accessibility and responsive breakpoints, API/UI integration and clean-install build. Review dependencies and license compatibility. Never weaken tests to make a build green.

## Agent 5 — DevEx, CI & Documentation Engineer

**Branch:** `chore/devex-ci-docs`
**Owns:** developer tooling/configuration outside frontend-owned paths, CI workflow files (coordinate with Agent 4), setup documentation and operational runbooks.

Make the Windows-first developer setup reproducible. Audit package scripts, environment variable documentation, lint/typecheck/test/build commands, CI caching and clean-checkout instructions. Document local database/API startup once architecture decisions are approved. Do not add speculative services or duplicate architecture decisions. Coordinate shared config changes with ChatGPT before editing.

---

## Integration and release rules

- ChatGPT is the frontend owner and technical integrator; the human owner retains product/release authority.
- Keep each feature behind a coherent PR and review all diffs/tests.
- No agent edits frontend-owned paths.
- Do not merge PR #1 or deploy a new production release without explicit owner approval.
- Prefer one vertical slice that works end-to-end over five disconnected demos.
