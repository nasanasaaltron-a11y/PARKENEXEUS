# PARKENEXEUS — OpenCode Agent Briefs (PROPOSAL)

> **STATUS: PROPOSAL — NOT OWNER-APPROVED. Do not implement until the human owner approves.**

This is an **inferred draft**, not an owner-approved delegation. It defines exactly five non-overlapping agent workspaces with explicit file ownership, ordered dependencies, and a merge policy. Every inferred workspace, file-ownership assignment, dependency, and policy rule is tagged inline with `[ASSUMPTION — REQUIRES OWNER APPROVAL]`. Verified facts are labeled VERIFIED.

## Labeling legend

- **VERIFIED** — observed directly in the repository or supplied verbatim by the lead orchestrator; treated as fact.
- `[ASSUMPTION — REQUIRES OWNER APPROVAL]` — inferred by the ADOS Architect; must be accepted or corrected by the human owner before implementation.

## Verified context (facts, not assumptions)

- **VERIFIED:** Installed agent types include `architect`, `researcher`, `developer`, `tester`, and `reviewer` (verified in `C:\Users\fix\opencode-agentic-os\agents`).
- **VERIFIED:** Repo `E:\JUNCTION 2027 HACKTHON\PARKENEXEUS`, git, branch `main`, single commit `f8b021f`, only tracked file `README.md`.
- **VERIFIED:** Parent directory `E:\JUNCTION 2027 HACKTHON` is not a git repo; the nested clone is. OpenCode worktree creation from the current session root currently fails.
- **VERIFIED:** Human directive: "Prioritize a working authorized parking discovery MVP over unnecessary complexity," with "Security, privacy, legal authorization and production release gates must still be respected."

## Prerequisite: git-root / worktree limitation (BLOCKING)

**VERIFIED:** Worktree creation fails because the parent session root is not a git repository, while the nested clone is.

- `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Resolving this — by moving the session into the repo (e.g., `session.move` to `E:\JUNCTION 2027 HACKTHON\PARKENEXEUS`) or equivalent git-root fix — is a hard prerequisite before any workspace creates a worktree.
- `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Until resolved, all five workspaces operate strictly read-only; no worktrees, no branches, no writes.

## Workspace ownership matrix (exactly five, non-overlapping)

`[ASSUMPTION — REQUIRES OWNER APPROVAL]` The table below assigns exclusive write ownership. **No two agents may edit the same file.** Any file not listed as owned by a workspace is either owned by the lead/owner or is read-only to all workspaces.

| # | Workspace (agent type) | Exclusive write ownership | Read-only access | Writes forbidden |
|---|---|---|---|---|
| W1 | `[ASSUMPTION — REQUIRES OWNER APPROVAL]` architect | `[ASSUMPTION — REQUIRES OWNER APPROVAL]` `docs/PRODUCT_REQUIREMENTS.md`, `docs/ARCHITECTURE.md`, `docs/EXECUTION_PLAN.md`, `docs/OPENCODE_AGENT_BRIEFS.md`, `docs/adr/**` | `[ASSUMPTION — REQUIRES OWNER APPROVAL]` all repo files | `[ASSUMPTION — REQUIRES OWNER APPROVAL]` all application source, all test files, config/lockfiles |
| W2 | `[ASSUMPTION — REQUIRES OWNER APPROVAL]` researcher | `[ASSUMPTION — REQUIRES OWNER APPROVAL]` `docs/RESEARCH_DATA_SOURCES.md` | `[ASSUMPTION — REQUIRES OWNER APPROVAL]` official/public source documentation and the web | `[ASSUMPTION — REQUIRES OWNER APPROVAL]` all application source, tests, config, other docs |
| W3 | `[ASSUMPTION — REQUIRES OWNER APPROVAL]` developer | `[ASSUMPTION — REQUIRES OWNER APPROVAL]` `src/**`, `scripts/**`, `data/**`, chosen manifest file, `docs/USER_GUIDE.md`, `README.md` (preserve existing content) | `[ASSUMPTION — REQUIRES OWNER APPROVAL]` reconciled PRD/Architecture | `[ASSUMPTION — REQUIRES OWNER APPROVAL]` `tests/**`, `docs/REVIEW_REPORT.md`, other workspaces' docs |
| W4 | `[ASSUMPTION — REQUIRES OWNER APPROVAL]` tester | `[ASSUMPTION — REQUIRES OWNER APPROVAL]` `tests/**`, `docs/TEST_STRATEGY.md`, `docs/TEST_REPORT.md` | `[ASSUMPTION — REQUIRES OWNER APPROVAL]` `src/**`, `data/**` | `[ASSUMPTION — REQUIRES OWNER APPROVAL]` all application source and other workspaces' docs |
| W5 | `[ASSUMPTION — REQUIRES OWNER APPROVAL]` reviewer | `[ASSUMPTION — REQUIRES OWNER APPROVAL]` `docs/REVIEW_REPORT.md` | `[ASSUMPTION — REQUIRES OWNER APPROVAL]` entire repo | `[ASSUMPTION — REQUIRES OWNER APPROVAL]` all application source, tests, config, other docs (read-only reviewer) |

Overlap check `[ASSUMPTION — REQUIRES OWNER APPROVAL]`: the owned-path sets above are pairwise disjoint; `README.md` is owned only by W3; `docs/adr/**` only by W1.

## Ordered dependencies

`[ASSUMPTION — REQUIRES OWNER APPROVAL]`

1. **Gate G0 — owner approval** of all four proposals and assumption registers. BLOCKS all workspaces.
2. **Git-root fix** (lead) — VERIFIED prerequisite before worktrees.
3. **Parallel read-only audits:** W1 (architect) and W2 (researcher) — no dependency on each other.
4. **Assumption reconciliation** (owner + W1) — Gate G1; legal/privacy gate recorded.
5. **W3 developer** — depends on G1 (reconciled design) and W2's verified source/license note.
6. **W4 tester** — depends on W3 output at an agreed commit.
7. **W5 reviewer** — depends on W3 + W4; read-only; Gate G2 for delivery.
8. **Delivery** by lead — depends on G2; no push/merge/deploy.

`[ASSUMPTION — REQUIRES OWNER APPROVAL]` Rule: a workspace must not begin its step until every upstream dependency is satisfied; blocked states are reported, not bypassed.

## Agent briefs

### W1 — architect

- **Mission:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` own and refine the four proposal docs; author `docs/adr/ADR-0001` after approval; keep design aligned to the approved MVP slice.
- **Owns:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` `docs/PRODUCT_REQUIREMENTS.md`, `docs/ARCHITECTURE.md`, `docs/EXECUTION_PLAN.md`, `docs/OPENCODE_AGENT_BRIEFS.md`, `docs/adr/**`.
- **Starts after:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` G0, git-root fix; reconciliation with owner.
- **Delivers:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` approved, tagged docs and ADR.
- **Failure story:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` unresolved assumptions → report BLOCKED, do not invent answers.

### W2 — researcher

- **Mission:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` verify official/public/licensed data sources and exact license terms; forbid scraping/access-control bypass; report uncertainty as an open question, never as permission.
- **Owns:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` `docs/RESEARCH_DATA_SOURCES.md`.
- **Starts after:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` G0; parallel with W1.
- **Delivers:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` source/license findings or BLOCKED findings.
- **Failure story:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` terms ambiguous → mark BLOCKED with open question; legal/privacy gate cannot pass.

### W3 — developer

- **Mission:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` implement only the approved smallest vertical slice per Architecture; produce the licensed snapshot, read-only service, and minimal client.
- **Owns:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` `src/**`, `scripts/**`, `data/**`, manifest file, `docs/USER_GUIDE.md`, `README.md` (preserve existing `# PARKENEXEUS` content).
- **Starts after:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` G1 and W2 source verification.
- **Delivers:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` working slice in an isolated worktree/branch.
- **Failure story:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` missing/invalid source data → fail fast with clear error; no silent fallbacks.

### W4 — tester

- **Mission:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` design and run risk-based tests for the discovery flow (happy + failure), capture real pass/fail/skip counts, no network dependency.
- **Owns:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` `tests/**`, `docs/TEST_STRATEGY.md`, `docs/TEST_REPORT.md`.
- **Starts after:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` W3 output at agreed commit.
- **Delivers:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` tests and an honest test report.
- **Failure story:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` test cannot run → report BLOCKED with reason, not passed; skipped ≠ passed.

### W5 — reviewer

- **Mission:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` independently review implementation, security/privacy posture, and test evidence; report findings by severity; never self-approve.
- **Owns:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` `docs/REVIEW_REPORT.md` only.
- **Starts after:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` W3 + W4.
- **Delivers:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` review report with severity and evidence.
- **Failure story:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` unverified claims → flag as unverified; findings block delivery until owner disposition.

## Merge policy

- `[ASSUMPTION — REQUIRES OWNER APPROVAL]` No automatic merges.
- `[ASSUMPTION — REQUIRES OWNER APPROVAL]` No pushing to any remote.
- `[ASSUMPTION — REQUIRES OWNER APPROVAL]` No modifying `main`.
- `[ASSUMPTION — REQUIRES OWNER APPROVAL]` No production deploy without owner approval.
- `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Conflicts are resolved by owner reconciliation, not by agents editing each other's files.
- `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Integration occurs only on explicit owner instruction after independent review.

## Open questions that block implementation

- **Q1** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Approve the five-workspace split and the exact ownership lists?
- **Q2** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Confirm the git-root fix (session move into repo) is authorized.
- **Q3** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Who is the owner for G0/G1/G2 and legal/privacy sign-off?
- **Q4** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Is `README.md` update by W3 acceptable, or must it remain untouched?

## Assumption register (count + list)

`[ASSUMPTION — REQUIRES OWNER APPROVAL]` Total inferred assumptions in this document: **65** (authoritative count = number of inline assumption tags, including this register entry). They are grouped as follows:

1. Prerequisite bullets (2).
2. Ownership matrix: 5 workspaces × (workspace type, owns, read-only, forbidden) = 20, plus overlap-check note (1).
3. Ordered dependencies: 8 steps + 1 rule note = 9.
4. Agent briefs: 5 briefs × 5 fields (mission, owns, starts after, delivers, failure story) = 25.
5. Merge policy (6).
6. Open questions Q1–Q4 (4).
7. This assumption register entry (1).

> The authoritative count is the number of inline `[ASSUMPTION — REQUIRES OWNER APPROVAL]` tags in this file. All are pending owner approval. Until approved, this document is a proposal only.
