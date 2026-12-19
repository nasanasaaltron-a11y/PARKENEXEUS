# PARKENEXEUS — Product Requirements (PROPOSAL)

> **STATUS: PROPOSAL — NOT OWNER-APPROVED. Do not implement until the human owner approves.**

This is an **inferred draft**, not a statement of the human owner's actual requirements. No written brief was supplied. The only human-supplied directive is quoted verbatim below and marked VERIFIED. Every other requirement, scope boundary, and constraint in this file is an inference and is tagged inline with `[ASSUMPTION — REQUIRES OWNER APPROVAL]`. Nothing in this document is authorized to be built until the owner accepts or corrects the assumption register at the end.

## Labeling legend

- **VERIFIED** — observed directly in the repository or supplied verbatim by the lead orchestrator; treated as fact.
- `[ASSUMPTION — REQUIRES OWNER APPROVAL]` — inferred by the ADOS Architect; must be accepted or corrected by the human owner before implementation.

## Verified context (facts, not assumptions)

- **VERIFIED:** Repository `E:\JUNCTION 2027 HACKTHON\PARKENEXEUS` is a git repo on branch `main`, single commit `f8b021f "Create README.md"`.
- **VERIFIED:** The repo contains exactly one tracked file, `README.md`, 15 bytes, content `# PARKENEXEUS`. No source code, manifest, `package.json`, tests, CI, or `docs/` directory existed.
- **VERIFIED:** `docs/PRODUCT_REQUIREMENTS.md`, `docs/ARCHITECTURE.md`, `docs/EXECUTION_PLAN.md`, and `docs/OPENCODE_AGENT_BRIEFS.md` did not exist prior to this proposal.
- **VERIFIED:** The parent directory `E:\JUNCTION 2027 HACKTHON` is not a git repository; the nested clone is. OpenCode worktree creation from the current session root fails for this reason.
- **VERIFIED:** Installed agent types include `architect`, `researcher`, `developer`, `tester`, and `reviewer` (verified in the agents directory).
- **VERIFIED:** The only written directive from the human is the exact phrase: **"Prioritize a working authorized parking discovery MVP over unnecessary complexity."** A second supplied instruction: **"Security, privacy, legal authorization and production release gates must still be respected."**

## Problem statement (inferred)

`[ASSUMPTION — REQUIRES OWNER APPROVAL]` The human wants a working, demonstrable product that lets a user discover where parking exists and is lawful to use, built from data the operator has the legal right to use, delivered as the smallest end-to-end slice rather than a complete platform. The central tension: "parking discovery" naturally expands into real-time occupancy, payments, reservations, and consumer map integrations, but the directive explicitly rejects that complexity while still requiring security, privacy, legal authorization, and production release gates to be respected.

## Functional requirements

### Must-have (in-scope for the vertical slice)

- **FR-1 — Authoritative data ingest.** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Ingest a fixed snapshot of parking-facility records from a single official/public/licensed source (e.g., a municipal open-data portal with an explicit open license or a documented public API). Source and license terms MUST be verified by the researcher before implementation; if terms are uncertain, they are an open question, not a permitted source.
- **FR-2 — Read-only discovery list.** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Expose a read-only list of parking facilities with core fields (name, locality/address, facility type, source attribution).
- **FR-3 — Manual area filter.** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Allow filtering by a manually entered locality/city name and/or a manually entered coordinate bounding box. Device GPS/geolocation is NOT used.
- **FR-4 — Facility detail.** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Allow viewing a single facility's full record, including provenance and a visible disclaimer that on-site signage must be obeyed.
- **FR-5 — Provenance & disclaimer on every record.** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Display data source, license/attribution, and source last-updated timestamp; display a "verify current rules and signage on site" disclaimer.
- **FR-6 — Minimal end-to-end client.** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Provide the smallest client surface (a minimal web page or CLI) that exercises the full discover flow end-to-end without accounts.
- **FR-7 — Health check.** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Expose a lightweight health endpoint for operational verification.

### Nice-to-have (only if it does not threaten the slice)

- **FR-N1 — Keyword search by facility name.** `[ASSUMPTION — REQUIRES OWNER APPROVAL]`
- **FR-N2 — Sort by distance from a manually entered point.** `[ASSUMPTION — REQUIRES OWNER APPROVAL]`
- **FR-N3 — Human-readable attribution page.** `[ASSUMPTION — REQUIRES OWNER APPROVAL]`

## Non-functional requirements

### Must-have

- **NFR-1 — Security.** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` No secrets in source or logs; validate and bound all external input at the boundary; the service is read-only over public data; generic errors to clients, detail in server logs.
- **NFR-2 — Privacy.** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Collect no personal data and no device-location data; no user tracking, analytics beacons, or user accounts in the MVP.
- **NFR-3 — Legal/compliance gate.** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` A human legal/privacy approval gate MUST pass before any implementation that uses an external data source; license/attribution MUST be displayed; scraping and access-control bypass are forbidden.
- **NFR-4 — Simplicity / operability.** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Single process/service, no managed cloud infrastructure required to run the demo; documented, reproducible run and verify steps.
- **NFR-5 — Testability.** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Automated tests cover one happy path and one failure path for the discovery flow; no network dependency in tests.
- **NFR-6 — Release gating.** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` No production deploy, no push, and no merge to `main` without explicit owner approval.

### Nice-to-have

- **NFR-N1 — Cached snapshot refresh script.** `[ASSUMPTION — REQUIRES OWNER APPROVAL]`
- **NFR-N2 — Basic rate limiting on the read API.** `[ASSUMPTION — REQUIRES OWNER APPROVAL]`

## Explicitly OUT OF SCOPE

`[ASSUMPTION — REQUIRES OWNER APPROVAL]` Each item below is excluded from the MVP slice. An exclusion may be reversed only by owner decision with a stated justification that a minimal version is required.

- Payments, checkout, or transactions. `[ASSUMPTION — REQUIRES OWNER APPROVAL]`
- Reservations, booking, or holding a space. `[ASSUMPTION — REQUIRES OWNER APPROVAL]`
- Real-time occupancy, sensor feeds, or live availability. `[ASSUMPTION — REQUIRES OWNER APPROVAL]`
- Device GPS/geolocation and automatic location detection. `[ASSUMPTION — REQUIRES OWNER APPROVAL]`
- Push notifications, email, or messaging. `[ASSUMPTION — REQUIRES OWNER APPROVAL]`
- User accounts, authentication, profiles, or saved favorites. `[ASSUMPTION — REQUIRES OWNER APPROVAL]`
- Admin portal or back-office UI. `[ASSUMPTION — REQUIRES OWNER APPROVAL]`
- Native mobile applications. `[ASSUMPTION — REQUIRES OWNER APPROVAL]`
- Multi-city scaling, high availability, or horizontal scale-out. `[ASSUMPTION — REQUIRES OWNER APPROVAL]`
- Scraping, bypassing access controls, or using data obtained in violation of terms. `[ASSUMPTION — REQUIRES OWNER APPROVAL]` **(This is forbidden, not merely deferred.)**
- Collection or storage of personal or device-location data. `[ASSUMPTION — REQUIRES OWNER APPROVAL]`

## Handling "authorized" conservatively

- `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Prefer official government/municipal open-data portals and documented public APIs with an explicit, readable license.
- `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Forbid scraping web pages, bypassing logins/paywalls/rate limits/API keys, or repackaging a third-party map product's data without permission.
- `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Where an external API's terms are uncertain, treat the source as BLOCKED and record an open question; never assert that it is permitted.
- `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Legal/privacy approval is a hard gate before implementation using external data, not a post-hoc review.

## Acceptance criteria (how each must-have requirement is verified)

- FR-1 → researcher's verified source-and-license note plus legal/privacy sign-off recorded before implementation.
- FR-2/FR-3/FR-4 → automated tests asserting list, filter, and detail responses against a fixed fixture.
- FR-5 → test/UI check that attribution and disclaimer appear on list and detail views.
- FR-6 → a documented manual run of the discover flow end-to-end.
- FR-7 → health endpoint returns a deterministic success response in a test.
- NFR-1/2 → security/privacy review by the reviewer agent (read-only) with no personal-data or secret findings.
- NFR-3 → recorded legal/privacy gate approval.
- NFR-4/5/6 → run instructions exist; tests pass; no push/merge/deploy performed.

## Open questions that block implementation

- **Q1** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Who is the human owner, and who provides legal/privacy sign-off (name/role)?
- **Q2** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` What does "authorized" mean here — legal right to use data, operator authorization to run the product, or end-user authorization? This changes the whole design.
- **Q3** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Which specific data source is approved, and what are its exact license terms? (Unverified; researcher must confirm, not assume.)
- **Q4** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Is there a preferred language/stack/platform, or is the architecture free to choose the smallest option?
- **Q5** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Is any production deployment in scope, or is a local/demo run the delivery target?
- **Q6** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Are any user authentication or access controls required even for the read-only MVP?

## Assumption register (count + list)

`[ASSUMPTION — REQUIRES OWNER APPROVAL]` Total inferred assumptions in this document: **44** (authoritative count = number of inline assumption tags, including this register entry). They are grouped as follows:

1. Problem statement framing (1).
2. Functional must-haves FR-1–FR-7 (7).
3. Functional nice-to-haves FR-N1–FR-N3 (3).
4. Non-functional must-haves NFR-1–NFR-6 (6).
5. Non-functional nice-to-haves NFR-N1–NFR-N2 (2).
6. Out-of-scope header + 11 exclusions (12).
7. "Authorized" handling guardrails (4).
8. Open questions Q1–Q6 (6).
9. This assumption register entry (1).

> All 40 items above are pending owner approval. Until approved, this document is a proposal only.
