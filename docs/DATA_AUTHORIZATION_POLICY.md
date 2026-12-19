# PARKENEXEUS — Data Authorization Policy

**Status:** Governance rules implemented as pre-ingestion validation and public API visibility gates. No real external source has yet been verified as licensed for use.

## Four-part test for public listing

1. **Legitimate source and right to use.** A documented right (open licence, API terms or operator submission) must permit ingest and republication. Scraping, access-control bypass and use contrary to terms are forbidden.
2. **Operator authorization.** The facility operator must have authorized parking operations, or the platform must not imply that the location is an authorized parking facility.
3. **Conditions and restrictions verified.** Applicable hours, permits, fees, access rules and restrictions must be evidenced.
4. **Sufficient evidence.** Each decision must have evidence references for source rights, operator authorization and operating conditions.

If any part is missing, the record remains unverified and is excluded from public discovery.

## Evidence requirements

| State | Minimum evidence | Publication |
|---|---|---|
| `eligible_for_human_review` | All source, operator and conditions gates plus matching evidence references and verification timestamp | Not public; human review still required |
| `staged_unverified` | Structurally valid but one or more authorization/evidence gates missing | Not public |
| `rejected` | Invalid identity, coordinates, provenance, timestamps, evidence, demo state or duplicate ID | Not imported |
| `demo` | Explicit synthetic record with matching demo verification state | Never part of real public inventory |

The import validator at `backend/src/ingest/validate-facility-import.js` returns validation metadata only. It does not persist, approve or publish records. Eligibility means **eligible for human review**, not legally approved or publicly discoverable.

## Independent legal checks

The following are separate statuses and must never be inferred from each other:

- Source data-use and publication rights.
- Operator authorization to provide parking.
- Land ownership/title.
- Land-use and zoning compatibility.
- Permission to construct and operate a parking facility.

The PostGIS schema stores ownership, zoning and operating-permission statuses separately. Unknown remains unknown.

## Demo data rules

- Synthetic fixtures are permitted only for development and demonstration.
- Every demo record must carry `isDemo: true` and `verification.state: "demo"`; the public API adds the `[DEMO DATA]` label.
- Demo records are hidden unless `includeDemo=true` is explicitly requested.
- Never fabricate real parking facilities, permissions, availability or legal status.

## Protected operator/reviewer workflow boundary

A future authenticated operator may submit facility identity, location, authorization statement, conditions and evidence references. A submission must enter an unverified/staged state. A human reviewer must independently inspect the evidence before any publication decision.

This protected workflow is **not yet implemented**. Authentication, organisation membership, reviewer RBAC, evidence-file storage, database persistence, review UI, audit writes and publication actions remain blocked until the relevant providers and security design are approved.

## Source register

| Source | Terms verified | Verdict |
|---|---|---|
| GOV.UK National Parking Platform | API terms unverified | BLOCKED |
| ParkenDD (Germany) | Per-city licences unverified | BLOCKED per city |
| SF Open Data Portal | Current terms not verified | BLOCKED |
| NMC / planning records | No authorized dataset/feed connected | REQUEST REQUIRED |
| Operator submissions | Policy permits manual evidence-backed intake | Future protected workflow |
| Synthetic fixtures | Synthetic only | Permitted, DEMO DATA only |

## Release gates

Production release, payments/bookings, real personal data or public operator/reviewer workflows require explicit owner approval and legal/privacy sign-off. This document is a product governance policy, not legal advice.
