# System Architecture

**Status:** Proposed baseline. Material choices require an accepted architecture decision record (ADR).

## Goals
Modular boundaries; geospatially correct facility/entrance data; traceable authorization and availability; secure reproducible development; incremental delivery without hardware dependency in the first release.

## Proposed monorepo
~~~text
apps/
  web/                 Driver and operator web app
  admin/               Verification and municipal console
  mobile/              Later mobile client
services/
  api/                 Domain API and authentication
  ai-engine/           CV inference adapters and evaluation
  iot-service/         MQTT/device ingestion
packages/
  contracts/           Shared API and event schemas
  ui/                  Shared design system
  config/              Shared tooling configuration
database/
  migrations/
  seeds/
infrastructure/
  docker/
  deployment/
docs/
  decisions/
tests/
  integration/
  e2e/
~~~

## Candidate technology baseline
| Concern | Candidate | Notes |
|---|---|---|
| Web | Next.js + TypeScript | Driver/operator experience |
| UI | Tailwind CSS + accessible primitives | Central design tokens |
| API | Python + FastAPI | Typed contracts |
| Database | PostgreSQL + PostGIS | Spatial queries and integrity |
| Cache | Redis | Add for a demonstrated workload |
| CV | PyTorch + OpenCV; evaluate YOLO-family models | Dataset, accuracy and licensing review |
| Maps | MapLibre + suitable OSM-compatible data | Check service terms and attribution |
| Device messaging | MQTT | Authenticated device identities |
| Local services | Docker Compose | Production orchestration is separate |
| CI | GitHub Actions | Lint, tests, build and dependency checks |

Do not install every candidate immediately. Pin only dependencies required by the first implementation milestone.

## Domain boundaries
Identity/access; facilities; verification/evidence; availability; discovery; devices; analytics.

## Conceptual data model
- users: identity reference, status and timestamps.
- facilities: owner, name, address, status, geometry, capacity and operating metadata.
- facility_entrances: facility, point geometry and access instructions.
- authorization_evidence: evidence type, protected storage reference, review status and expiry.
- verification_reviews: decision, reviewer, reason and timestamps.
- availability_observations: facility/zone, source, counts, confidence, observed_at and received_at.
- devices: facility, type, credential reference, status and last_seen_at.
- user_reports: category, facility, status and resolution.
- audit_events: actor, action, entity reference and timestamp.

Use PostGIS geometry and spatial indexes. Do not store raw camera footage in the relational database.

## Availability flow
1. Receive manual, sensor or CV observation.
2. Authenticate source and validate payload.
3. Persist observation with provenance and timestamps.
4. Apply freshness and quality rules.
5. Reconcile conflicts using explicit tested policy.
6. Expose state with provenance; use Unknown when evidence is stale or insufficient.

Missing data must never silently become zero occupancy or guaranteed availability.

## CV and IoT boundaries
CV produces occupancy observations for configured parking zones. It does not determine ownership, authorization or public access. Evaluate dataset provenance, camera-angle limits, lighting/weather performance and false-positive/negative rates. No face recognition.

Each IoT device needs an individual identity, revocation path, schema version and heartbeat. Scope MQTT topics by environment/device; validate message size, rate and schema; reject unauthenticated publishers.

## API and operations
Version APIs (for example /api/v1); publish OpenAPI; validate inputs; enforce server-side roles; paginate and bound spatial searches; use idempotency for retryable ingestion. Add health/readiness endpoints, structured logs, request IDs, ingestion lag, stale-observation counts and device last-seen monitoring. Never log secrets, precise user locations or raw imagery.

## Deployment
Start local development with web, API and PostgreSQL/PostGIS. Add Redis, MQTT and AI workers only when their milestone is implemented. Keep secrets out of Git and use managed secret storage in deployed environments.
