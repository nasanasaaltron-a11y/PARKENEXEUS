# PARKENEXEUS — Data Model

**STATUS: IMPLEMENTED under `api/` (commit `69bda44`) with independent QA and review; see `docs/QA_TEST_RESULTS.md` and `docs/CODE_REVIEW.md`.** This defines the record shape enforced by the API and consumed by the frontend.

## Facility record

| Field | Type | Nullable | Notes |
| --- | --- | --- | --- |
| `id` | string | no | Stable unique id |
| `name` | string | no | Internal name |
| `displayName` | string | no | Shown to users; `[DEMO DATA]` prefix required when `isDemo` |
| `locality` | string | no | City/district for manual filtering |
| `address` | string | no | Street address or descriptive location |
| `latitude` | number | no | −90..90 |
| `longitude` | number | no | −180..180 |
| `facilityType` | enum | no | `surface`, `garage`, `street`, `other` |
| `operator.name` | string | no | Facility operator |
| `operator.authorizationVerified` | boolean | no | Operator authorized parking? |
| `verification.state` | enum | no | `verified`, `unverified`, `demo` |
| `verification.sourceRight` | boolean | no | We may publish the information |
| `verification.operatorAuthorization` | boolean | no | Operator authorizes parking |
| `verification.conditionsVerified` | boolean | no | Restrictions/conditions checked |
| `verification.evidence` | array | no | `[{type, reference}]`; may be empty for demo |
| `verification.verifiedAt` | ISO string | yes | Null unless verified/demo |
| `availability.state` | enum | no | `known`, `unknown`, `stale` |
| `availability.spacesFree` | integer | yes | Only when state is `known` |
| `availability.spacesTotal` | integer | yes | Capacity if known |
| `availability.source` | string | yes | Where the number came from |
| `availability.observedAt` | ISO string | yes | When observed |
| `conditions` | string[] | no | Human-readable restrictions |
| `source.name` | string | no | Data source |
| `source.url` | string | no | Source URL |
| `source.license` | string | no | Licence identifier |
| `source.attribution` | string | no | Attribution required by licence |
| `source.retrievedAt` | ISO string | no | When fetched |
| `isDemo` | boolean | no | Synthetic fixture flag |
| `disclaimer` | string | no | "Verify current rules and signage on site…" |

## Verification state machine

- `unverified` → cannot become public. May become `verified` only when all of `sourceRight`, `operatorAuthorization`, `conditionsVerified` are true with recorded evidence.
- `verified` → public. Requires non-empty evidence and `verifiedAt`.
- `demo` → synthetic only; never public; visible only with `includeDemo=true`; always labelled.

Invariant (server-enforced): `verification.state === "verified"` implies all three booleans true and `isDemo === false`. Any violation is a data error and must fail closed (excluded from public output).

## Availability freshness semantics

| State | Meaning | UI |
| --- | --- | --- |
| `known` | Observed recently from a named source | Show `spacesFree`/`spacesTotal` + source + observedAt |
| `stale` | Last observation too old to trust | Show "Unknown (last seen …)" — never a number as current |
| `unknown` | Missing, unsupported, or demo | Show "Unknown" |

Freshness threshold is configurable; default proposal: older than 60 minutes = `stale`. Never invent numbers for `unknown`/`stale`.

## Demo fixtures

- File: `data/facilities.demo.json` (developer-owned, not yet created).
- Every record: `isDemo: true`, `verification.state: "demo"`, obviously synthetic names (`Demo Lot A — synthetic`), mixed availability states (known/unknown/stale).
- `data/facilities.json` for real licensed records must stay `[]` until a source's terms are verified.
