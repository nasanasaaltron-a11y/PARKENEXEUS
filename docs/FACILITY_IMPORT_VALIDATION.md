# Governed Facility Import Validation

**Status:** Implemented as a pre-ingestion validation module. It is not a database importer, approval system, or publication endpoint.

## Purpose

`validateFacilityImport(records)` validates a batch before it can be handed to a future authenticated ingestion/review workflow. It returns only row indexes, record IDs, classification states and reason/error codes. It never returns the submitted payload.

## Classifications

| State | Meaning | Public visibility |
| --- | --- | --- |
| `eligible_for_human_review` | Structurally valid and all source-use, operator-authorisation, operating-condition and evidence gates are present | Not public; requires human review |
| `staged_unverified` | Structurally valid, but one or more verification/evidence gates are missing | Not public |
| `demo` | Explicit synthetic fixture with matching demo verification state | Never public inventory |
| `rejected` | Invalid schema, coordinates, provenance, timestamps, evidence, demo state, or duplicate ID | Not imported |

Eligibility is not approval. No row is auto-approved or published by this module.

## Required verification evidence for review eligibility

An eligible row must have all of the following:

- `verification.sourceRight === true` and evidence of type `source_right`, `source_license`, `licence`, `license`, or `terms`.
- `verification.operatorAuthorization === true` and `operator.authorizationVerified === true`, with evidence of type `operator_authorization`, `operator_authorisation`, or `operator_permission`.
- `verification.conditionsVerified === true` with evidence of type `conditions`, `operating_conditions`, or `restrictions`.
- A valid ISO timestamp in `verification.verifiedAt`.
- Source name, licence, attribution and retrieval timestamp.
- Valid facility identity, type and WGS84 latitude/longitude.

Ownership/title, zoning/land-use, and permission to operate remain independent legal checks in the PostGIS model. This validator does not infer or approve any of them.

## Use

The module is dependency-free and can be imported by a future protected ingestion service:

```js
import { validateFacilityImport } from './src/ingest/validate-facility-import.js';

const report = validateFacilityImport(records);
if (!report.ok) {
  // Reject malformed batch rows and inspect report.results.
}
// Send eligible rows to a human-review queue only after auth/RBAC and
// evidence storage have been implemented. Keep staged rows non-public.
```

Run its tests with the existing backend suite:

```bash
cd backend
npm test
```

## Not implemented

- File upload or remote data fetching.
- Source licence discovery or legal interpretation.
- Authentication, organisation membership, reviewer RBAC or evidence-file storage.
- Database persistence, human review UI, approval actions, audit-event writes or public publication.
- Real Nagpur facility data.

Do not use this module as a substitute for legal review, operator consent, field verification or server-side authorization.
