# PARKENEXEUS — Execution Plan (PROPOSAL)

> **STATUS: PROPOSAL — NOT OWNER-APPROVED. Do not implement until the human owner approves.**

This is an **inferred draft** sequencing of work, not an owner-approved plan. Every inferred step, owner assignment, gate, input/output, and rollback is tagged inline with `[ASSUMPTION — REQUIRES OWNER APPROVAL]`. Verified facts are labeled VERIFIED. No implementation step may begin before owner approval (Gate G0).

## Labeling legend

- **VERIFIED** — observed directly in the repository or supplied verbatim by the lead orchestrator; treated as fact.
- `[ASSUMPTION — REQUIRES OWNER APPROVAL]` — inferred by the ADOS Architect; must be accepted or corrected by the human owner before implementation.

## Verified context (facts, not assumptions)

- **VERIFIED:** Repo `E:\JUNCTION 2027 HACKTHON\PARKENEXEUS`, git, branch `main`, single commit `f8b021f`, only tracked file `README.md` (15 bytes, `# PARKENEXEUS`).
- **VERIFIED:** Parent directory `E:\JUNCTION 2027 HACKTHON` is not a git repo; nested clone is. OpenCode worktree creation from the current session root fails.
- **VERIFIED:** Installed agent types: `architect`, `researcher`, `developer`, `tester`, `reviewer`.
- **VERIFIED:** Human directive: "Prioritize a working authorized parking discovery MVP over unnecessary complexity," with "Security, privacy, legal authorization and production release gates must still be respected."
- **VERIFIED:** The four proposal documents were absent before this work.

## Hard gating rule

**VERIFIED-derived process rule:** Implementation is BLOCKED until the human owner approves the tagged assumption registers across the four proposal documents. (`[ASSUMPTION — REQUIRES OWNER APPROVAL]` applied to the exact approval mechanics.) No agent may write application source, tests, config, or migrations before Gate G0 passes.

## Sequence (ordered, gated)

### Step 0 — Owner approval (Gate G0)

- **Owner:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` human owner (approver) + lead orchestrator (facilitator).
- **Input:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` the four proposal documents and their assumption registers.
- **Output:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` explicit written acceptance/corrections per assumption; legal/privacy gate decision.
- **Gate:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` BLOCKING — no later step starts until G0 passes.
- **Rollback:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` revise proposals and re-request approval; no code touched.

### Step 1 — Project registration

- **Owner:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` lead orchestrator / project-manager function.
- **Input:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` approved scope from Step 0.
- **Output:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` `PROJECT_INDEX.md` entry and project status document reflecting approved scope and open items.
- **Gate:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` registration recorded before work begins.
- **Rollback:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` amend the status document; no code touched.

### Step 2 — Git-root fix (prerequisite for parallel work)

- **Owner:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` lead orchestrator with owner consent.
- **Input:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` confirmed worktree failure.
- **VERIFIED problem:** current session root (`E:\JUNCTION 2027 HACKTHON`) is not a git repo, so worktree creation fails; the nested clone is a git repo.
- **Output:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` session moved into the repo (or equivalent git-root resolution) so worktrees/branches can be created from a git root.
- **Gate:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` worktree creation verified to succeed before Step 3 worktrees are used.
- **Rollback:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` return session to prior directory; no code touched.

### Step 3 — Parallel read-only audits

- **Owners:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` architect (architecture audit) and researcher (data-source/license audit), in parallel, read-only.
- **Input:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` approved scope; Step 2 git-root fix.
- **Output:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` architect refinements to `docs/ARCHITECTURE.md` and ADR; researcher's `docs/RESEARCH_DATA_SOURCES.md` with verified source/license terms or explicit BLOCKED findings.
- **Gate:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` audits completed; no source edits permitted in this step.
- **Rollback:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` discard audit notes; no code touched.

### Step 4 — Assumption reconciliation (Gate G1)

- **Owner:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` human owner + architect.
- **Input:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Step 3 audit outputs; all tagged assumptions.
- **Output:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` accepted/corrected assumption registers; updated PRD/Architecture; resolved data source and stack; legal/privacy approval recorded.
- **Gate:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` BLOCKING — no implementation before G1 passes and legal/privacy gate is approved.
- **Rollback:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` return to Step 3/0; no code touched.

### Step 5 — Implementation (developer)

- **Owner:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` developer workspace, in its own worktree/branch.
- **Input:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` reconciled, approved design; verified licensed snapshot.
- **Output:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` minimal service, licensed snapshot data file, and minimal client per `docs/ARCHITECTURE.md`.
- **Gate:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` G1 passed; worktree isolation active; no shared-file edits.
- **Rollback:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` discard the developer worktree/branch; main untouched.

### Step 6 — Tests (tester)

- **Owner:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` tester workspace, own worktree/branch, owns `tests/**`.
- **Input:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` developer output at an agreed commit.
- **Output:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` `docs/TEST_STRATEGY.md`, `docs/TEST_REPORT.md`, and tests covering happy + failure paths.
- **Gate:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` narrow suite then broader suite run; real pass/fail/skip counts captured.
- **Rollback:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` quarantine flaky tests with recorded reason; no weakening of assertions.

### Step 7 — Independent review (Gate G2)

- **Owner:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` reviewer workspace (read-only, no source edits).
- **Input:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` implementation + test report.
- **Output:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` `docs/REVIEW_REPORT.md` with findings by severity.
- **Gate:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` BLOCKING for delivery — owner disposes of findings; no self-approval.
- **Rollback:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` return findings to developer via owner, re-test, re-review.

### Step 8 — Delivery

- **Owner:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` lead orchestrator.
- **Input:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` approved scope, test report, review report.
- **Output:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` delivery report with STATUS / CHANGES / EVIDENCE / LIMITATIONS / NEXT.
- **Gate:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` no push, no merge to `main`, no production deploy without explicit owner approval.
- **Rollback:** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` withhold delivery; keep artifacts in worktrees.

## Merge and deploy policy

- `[ASSUMPTION — REQUIRES OWNER APPROVAL]` No automatic merges.
- `[ASSUMPTION — REQUIRES OWNER APPROVAL]` No pushing to any remote.
- `[ASSUMPTION — REQUIRES OWNER APPROVAL]` No modifying `main`.
- `[ASSUMPTION — REQUIRES OWNER APPROVAL]` No production deploy without owner approval.
- `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Integration only by explicit owner decision; agents work in isolated worktrees until then.

## Open questions that block implementation

- **Q1** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Who signs G0/G1/G2 and the legal/privacy gate?
- **Q2** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` What exactly counts as owner approval (written message, ticket, signature)?
- **Q3** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Is local demo the delivery target, or is a deploy authorized?
- **Q4** `[ASSUMPTION — REQUIRES OWNER APPROVAL]` Which data source is approved and are its terms verified by the researcher?

## Assumption register (count + list)

`[ASSUMPTION — REQUIRES OWNER APPROVAL]` Total inferred assumptions in this document: **59** (authoritative count = number of inline assumption tags, including this register entry). They are grouped as follows:

1. Hard gating rule approval mechanics (1).
2. Steps 0–8, each with owner, input, output, gate, rollback = 5 assumptions × 9 steps = 45, minus Step 2's VERIFIED problem line (that line is VERIFIED, not tagged) → 45 tagged across step fields, plus Step 3 parallel-owner note already counted.
3. Merge/deploy policy (5).
4. Open questions Q1–Q4 (4).
5. This assumption register entry (1).

> Note: the numeric total above is a summary; the authoritative count is the number of inline `[ASSUMPTION — REQUIRES OWNER APPROVAL]` tags in this file. All are pending owner approval. Until approved, this document is a proposal only.
