# PARKENEXEUS — Architecture (PROPOSAL)

> **STATUS: PROPOSAL — NOT OWNER-APPROVED. Do not implement until the human owner approves.**

This is an **inferred draft**, not the human owner's approved design. It is derived from the single verified directive quoted below and from the empty repository state. Every architecture decision, stack choice, data-model field, endpoint, role, and file-ownership assignment is tagged inline with `[ASSUMPTION — REQUIRES OWNER APPROVAL]`. Nothing here is authorized to be built until the owner accepts or corrects the assumption register at the end.

## Labeling legend

- **VERIFIED** — observed directly in the repository or supplied verbatim by the lead orchestrator; treated as fact.
- `[ASSUMPTION — REQUIRES OWNER APPROVAL]` — inferred by the ADOS Architect; must be accepted or corrected by the human owner before implementation.

## Verified context (facts, not assumptions)

- **VERIFIED:** Repo `E:\JUNCTION 2027 HACKTHON\PARKENEXEUS`, git, branch `main`, single commit `f8b021f "Create README.md"`.
- **VERIFIED:** Only tracked file is `README.md` (15 bytes, `# PARKENEXEUS`). No source, manifest, tests, CI, or `docs/` directory existed.
- **VERIFIED:** Parent directory `E:\JUNCTION 2027 HACKTHON` is not a git repo; the nested clone is. Worktree creation from the current session root fails.
- **VERIFIED:** Installed agent types: `architect`, `researcher`, `developer`, `tester`, `reviewer`.
- **VERIFIED:** Only human directive: "Prioritize a working authorized parking discovery MVP over unnecessary complexity," with "Security, privacy, legal authorization and production release gates must still be respected."

## Problem (inferred)

`[ASSUMPTION — REQUIRES OWNER APPROVAL]` Produce the smallest end-to-end, authorized parking-discovery product: a user can discover lawful parking locations from a single licensed official dataset via a read-only service and minimal client, with provenance and a verify-on-site disclaimer, while security/privacy/legal/release gates are enforced.

## Requirements summary

`[ASSUMPTION — REQUIRES OWNER APPROVAL]` Functional: licensed data ingest (FR-1), read-only list/filter/detail (FR-2–FR-4), provenance + disclaimer (FR-5), minimal client (FR-6), health check (FR-7). Non-functional: security (NFR-1), privacy (NFR-2), legal gate (NFR-3), simplicity/operability (NFR-4), testability (NFR-5), release gating (NFR-6). Full detail in `docs/PRODUCT_REQUIREMENTS.md`.

## Current system and constraints

- **VERIFIED:** The repository is a blank slate — there is no existing architecture to extend beyond the README. Any design here is greenfield.
- `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Constraint: no user accounts, no personal/device-location data, no external managed infrastructure required for the demo.
- **VERIFIED:** Constraint: worktrees cannot be created until the session root problem is fixed (see `docs/EXECUTION_PLAN.md` and `docs/OPENCODE_AGENT_BRIEFS.md`).
- `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Constraint: external data use is BLOCKED until the researcher verifies source/license terms and a human legal/privacy gate approves.

## Options

### Option 0 — "Extend the current design" (minimal checked-in snapshot)

`[ASSUMPTION — REQUIRES OWNER APPROVAL]` Keep the repo as-is plus: a single self-contained service with a checked-in licensed data snapshot, a read-only JSON API, and a minimal static client. No database, no background worker, no cloud infra.

- **Components:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` (1) static licensed snapshot file; (2) single-process read-only HTTP service; (3) minimal client page.
- **Data model:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` flat JSON array of facility records loaded at startup.
- **Interfaces:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` `GET /health`, `GET /facilities`, `GET /facilities/{id}`.
- **Failure modes:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` bad snapshot → fail fast at startup with a clear error; malformed query → 400 with generic message; unknown id → 404.
- **Operational cost:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` lowest — one process, one data file, no migrations.
- **Migration path:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` can later add a store/import pipeline behind the same API without changing clients.
- **Trade-off:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` minimum complexity and fastest working slice; sacrifices data freshness (snapshot only) and scale.

### Option 1 — Snapshot import pipeline + embedded store

`[ASSUMPTION — REQUIRES OWNER APPROVAL]` Add an import script that periodically fetches the official source into an embedded database (e.g., SQLite), with the same read-only API and client.

- **Components:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` (1) import/refresh script; (2) embedded DB; (3) read-only service; (4) minimal client.
- **Data model:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` normalized `facility` table plus a source-provenance table.
- **Interfaces:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` same API as Option 0 plus an internal refresh entry point (not exposed publicly).
- **Failure modes:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` upstream API change/outage → last-good snapshot stays served; schema drift → import fails loudly.
- **Operational cost:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` moderate — a second component, a DB file, and scheduler/cron considerations.
- **Migration path:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` natural upgrade from Option 0 when freshness becomes a requirement.
- **Trade-off:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` better freshness; violates "smallest slice" and adds scheduling/operational surface.

### Option 2 — Managed map platform / real-time / microservices

`[ASSUMPTION — REQUIRES OWNER APPROVAL]` Use a third-party maps platform, real-time occupancy feeds, and multiple services.

- **Trade-off:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` rejected — high complexity, external dependencies, likely licensing/privacy exposure, and direct conflict with the stated directive. Retained only as an explicitly rejected alternative.

## Decision

`[ASSUMPTION — REQUIRES OWNER APPROVAL]` **Choose Option 0.** It is the smallest design that delivers a working, testable, authorized end-to-end vertical slice. We optimize for: (a) a demonstrable working slice, (b) low operational cost, (c) clear, verifiable data provenance and legal posture. We deliberately sacrifice: live data freshness, horizontal scalability, real-time availability, and any paid/map-platform integration. Option 1 is the documented upgrade path if the owner later prioritizes freshness.

## Components, owners, interfaces, failure stories

Each component below has an accountable owner (role), an interface, and a failure story. All assignments are `[ASSUMPTION — REQUIRES OWNER APPROVAL]`.

| Component | Owner (role) | Interface | Failure story |
|---|---|---|---|
| Licensed snapshot data file | `[ASSUMPTION — REQUIRES OWNER APPROVAL]` researcher (verify source/license), developer (produce file) | `[ASSUMPTION — REQUIRES OWNER APPROVAL]` versioned JSON file with source/license metadata | `[ASSUMPTION — REQUIRES OWNER APPROVAL]` source unverified → BLOCKED before build; malformed file → fail fast at startup |
| Read-only discovery service | `[ASSUMPTION — REQUIRES OWNER APPROVAL]` developer | `[ASSUMPTION — REQUIRES OWNER APPROVAL]` HTTP `GET` endpoints listed below | `[ASSUMPTION — REQUIRES OWNER APPROVAL]` bad input → 400 generic; unknown id → 404; load failure → process exits with logged cause |
| Minimal client | `[ASSUMPTION — REQUIRES OWNER APPROVAL]` developer | `[ASSUMPTION — REQUIRES OWNER APPROVAL]` static page/CLI calling the API | `[ASSUMPTION — REQUIRES OWNER APPROVAL]` API unreachable → clear user-facing error, no crash |
| Test suite | `[ASSUMPTION — REQUIRES OWNER APPROVAL]` tester | `[ASSUMPTION — REQUIRES OWNER APPROVAL]` project test runner against fixtures | `[ASSUMPTION — REQUIRES OWNER APPROVAL]` missing fixture → explicit failure, not a skip counted as pass |
| Independent review | `[ASSUMPTION — REQUIRES OWNER APPROVAL]` reviewer | `[ASSUMPTION — REQUIRES OWNER APPROVAL]` `docs/REVIEW_REPORT.md` | `[ASSUMPTION — REQUIRES OWNER APPROVAL]` findings → delivery blocked until owner disposition |

## Data model (all fields `[ASSUMPTION — REQUIRES OWNER APPROVAL]`)

A single `facility` record in a versioned JSON array:

- `id` — stable identifier from the source. `[ASSUMPTION — REQUIRES OWNER APPROVAL]`
- `name` — human-readable facility name. `[ASSUMPTION — REQUIRES OWNER APPROVAL]`
- `locality` / `address` — locality and address text. `[ASSUMPTION — REQUIRES OWNER APPROVAL]`
- `latitude`, `longitude` — coordinates as published by the source (static, not device-derived). `[ASSUMPTION — REQUIRES OWNER APPROVAL]`
- `facility_type` — e.g., garage, surface lot. `[ASSUMPTION — REQUIRES OWNER APPROVAL]`
- `capacity` — optional published capacity. `[ASSUMPTION — REQUIRES OWNER APPROVAL]`
- `hours` — optional published opening hours. `[ASSUMPTION — REQUIRES OWNER APPROVAL]`
- `pricing_reference` — optional link to official pricing page; no payment processing. `[ASSUMPTION — REQUIRES OWNER APPROVAL]`
- `source_url` — provenance link. `[ASSUMPTION — REQUIRES OWNER APPROVAL]`
- `license` / `attribution` — license identifier and required credit text. `[ASSUMPTION — REQUIRES OWNER APPROVAL]`
- `source_last_updated` — source-provided freshness timestamp. `[ASSUMPTION — REQUIRES OWNER APPROVAL]`
- `verification_disclaimer` — "obey on-site signage" notice. `[ASSUMPTION — REQUIRES OWNER APPROVAL]`

## Interfaces — API endpoints (all `[ASSUMPTION — REQUIRES OWNER APPROVAL]`)

- `GET /health` — deterministic liveness response. `[ASSUMPTION — REQUIRES OWNER APPROVAL]`
- `GET /facilities?locality=<text>&limit=<n>` — filtered list. `[ASSUMPTION — REQUIRES OWNER APPROVAL]`
- `GET /facilities?bbox=<minLon,minLat,maxLon,maxLat>&limit=<n>` — bounding-box filter from manually entered coordinates. `[ASSUMPTION — REQUIRES OWNER APPROVAL]`
- `GET /facilities/{id}` — single facility detail including provenance and disclaimer. `[ASSUMPTION — REQUIRES OWNER APPROVAL]`

Boundary rules `[ASSUMPTION — REQUIRES OWNER APPROVAL]`: cap `limit`; validate numeric ranges for `bbox`; cap string lengths; return generic errors; no personal/device-location data in requests or logs.

## Authorization, security, privacy design

- `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Data sources restricted to official/public/licensed sources with verified terms; scraping and access-control bypass forbidden.
- `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Researcher verifies terms and records them; uncertainty is an open question, never an assertion of permission.
- `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Human legal/privacy gate is a hard prerequisite before implementation using external data.
- `[ASSUMPTION — REQUIRES OWNER APPROVAL]` No secrets in source/tests/logs; input validated at boundary; read-only endpoints; generic client errors.
- `[ASSUMPTION — REQUIRES OWNER APPROVAL]` No personal data, device location, tracking, or accounts.

## Risks (likelihood, impact, mitigation)

- **Data-source terms unknown.** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Likelihood: high. Impact: high (legal). Mitigation: researcher verifies; human legal/privacy gate; treat uncertainty as BLOCKED.
- **License/attribution non-compliance.** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Likelihood: medium. Impact: high. Mitigation: attribution fields and disclaimer rendered on every record; reviewer check.
- **Input abuse of `bbox`/`limit`.** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Likelihood: medium. Impact: low/medium. Mitigation: range/length caps and bounded query cost.
- **Stale snapshot misleads users.** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Likelihood: medium. Impact: medium. Mitigation: display `source_last_updated` and verify-on-site disclaimer.
- **Scope creep toward payments/real-time.** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Likelihood: medium. Impact: medium. Mitigation: explicit out-of-scope list; owner approval to expand.
- **Worktree/session-root blocker.** **VERIFIED:** current worktree creation fails. Impact: medium (process). Mitigation: git-root fix prerequisite before parallel work (see Execution Plan).

## Acceptance (requirement → verification)

- FR-1 / NFR-3 → recorded source verification + legal/privacy gate approval. `[ASSUMPTION — REQUIRES OWNER APPROVAL]`
- FR-2–FR-4 / NFR-5 → automated list/filter/detail tests on a fixed fixture. `[ASSUMPTION — REQUIRES OWNER APPROVAL]`
- FR-5 → provenance/disclaimer present in responses and UI. `[ASSUMPTION — REQUIRES OWNER APPROVAL]`
- FR-6 / FR-7 → documented end-to-end run and health check test. `[ASSUMPTION — REQUIRES OWNER APPROVAL]`
- NFR-1 / NFR-2 → reviewer security/privacy pass with no findings. `[ASSUMPTION — REQUIRES OWNER APPROVAL]`
- NFR-6 → no push/merge/deploy performed. `[ASSUMPTION — REQUIRES OWNER APPROVAL]`

## ADR plan

`[ASSUMPTION — REQUIRES OWNER APPROVAL]` A decision record `docs/adr/ADR-0001-mvp-slice-and-stack.md` is to be authored by the architect workspace after owner approval to capture the Option 0 choice and stack selection. It is **planned, not created**, in this proposal set.

## Open questions that block implementation

- **Q1** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Who is the owner/approver for architecture and legal/privacy sign-off?
- **Q2** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Meaning of "authorized" (data-use right vs operator authorization vs user authorization)?
- **Q3** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Which specific official source and license terms are approved? (Not verified; do not assume.)
- **Q4** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Is the language/stack free choice, or is there a mandated stack?
- **Q5** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Is production deployment in scope, or local demo only?

## Assumption register (count + list)

`[ASSUMPTION — REQUIRES OWNER APPROVAL]` Total inferred assumptions in this document: **83** (authoritative count = number of inline assumption tags, including this register entry). They are grouped as follows:

1. Problem statement (1).
2. Requirements summary (1).
3. Greenfield constraints: no accounts/personal data/no infra; external data BLOCKED (2).
4. Option 0: header + components + data model + interfaces + failure modes + operational cost + migration path + trade-off (8).
5. Option 1: header + components + data model + interfaces + failure modes + operational cost + migration path + trade-off (8).
6. Option 2: header + trade-off (2).
7. Decision paragraph (1).
8. Components table: 5 components × 3 fields (owner/interface/failure) = 15 (some rows include component-name tags) plus header note (counted in total below).
9. Data model: 12 fields.
10. API endpoints: 4 endpoints + 1 boundary-rules note = 5.
11. Authorization/security/privacy: 5.
12. Risks: 5 tagged risks (the 6th is VERIFIED).
13. Acceptance: 6.
14. ADR plan (1).
15. Open questions Q1–Q5 (5).
16. This assumption register entry (1).

> All tagged items are pending owner approval. Until approved, this document is a proposal only.
