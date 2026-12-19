# PARKENEXEUS — Data Model

**STATUS: IMPLEMENTED (MVP).** The JSON store, normalization allowlist and visibility invariants are implemented in `backend/src/store.js`. The latest API regression suite exercises these rules.

## Facility record

| Field | Type | Nullable | Notes |
| --- | --- | --- | --- |
| `id` | string | no | Stable unique id |
| `name` | string | no | Internal name |
| `displayName` | string | no | User-facing; `[DEMO DATA]` prefix required when `isDemo` |
| `locality` | string | no | City/district for manual filtering |
| `address` | string | no | Street address or descriptive location |
| `latitude` | number | no | −90..90 |
| `longitude` | number | no | −180..180 |
| `facilityType` | enum | no | `surface`, `garage`, `street`, `other` |
| `operator.name` | string | no | Facility operator |
| `operator.authorizationVerified` | boolean | no | Operator authorization flag |
| `verification.state` | enum | no | `verified`, `unverified`, `demo` |
| `verification.sourceRight` | boolean | no | Right to publish source information |
| `verification.operatorAuthorization` | boolean | no | Operator authorizes parking |
| `verification.conditionsVerified` | boolean | no | Restrictions/conditions checked |
| `verification.evidence` | array | no | `[{type, reference}]`; reference required for public verified records |
| `verification.verifiedAt` | ISO string | yes | Required for public verified records |
| `availability.state` | enum | no | `known`, `unknown`, `stale` |
| `availability.spacesFree` | integer | yes | Only when state is `known` and value is integer |
| `availability.spacesTotal` | integer | yes | Capacity if known |
| `availability.source` | string | yes | Where count came from |
| `availability.observedAt` | ISO string | yes | When observed |
| `conditions` | string[] | no | Human-readable restrictions |
| `source.name/url/license/attribution/retrievedAt` | strings | varies | Source provenance and attribution |
| `isDemo` | boolean | no | Synthetic fixture flag |
| `disclaimer` | string | no | Verify rules and signage on site |

## Verification invariant

Public records require `state === "verified"`, `isDemo === false`, all three authorization booleans true, non-empty evidence with references, and a non-empty `verifiedAt`. Any violation fails closed and is excluded.

Demo records are synthetic only, never public unless `includeDemo=true`, and always labelled `[DEMO DATA]`.

## Availability freshness

| State | Meaning | UI |
| --- | --- | --- |
| `known` | Valid integer observation from a named source | Show count + source + observedAt |
| `stale` | Observation too old to trust | Show unknown + last observation time |
| `unknown` | Missing, unsupported, or demo | Show unknown |

A `known` value without an integer `spacesFree` is downgraded to `unknown`. Never invent numbers for stale/unknown.

## Data files

- `backend/data/facilities.demo.json`: five synthetic fixtures for interface development; not real parking facilities.
- `backend/data/facilities.json`: intentionally `[]` until source terms, operator authorization and conditions are verified and recorded.
