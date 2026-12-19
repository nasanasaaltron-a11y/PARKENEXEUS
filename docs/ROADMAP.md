# Delivery Roadmap

Milestones are outcome-based; dates and estimates wait until team capacity and field scope are known.

## M0 — Repository foundation
- [x] Audit repository and permissions.
- [x] Create isolated bootstrap branch.
- [ ] Add product/architecture documentation and hygiene files.
- [ ] Add issue templates and CI baseline.
- [ ] Review and merge bootstrap changes.

## M1 — Local developer foundation
- [ ] Select and pin runtime versions.
- [ ] Reproducible web/API setup.
- [ ] Docker Compose for PostgreSQL/PostGIS.
- [ ] Health checks and environment validation.
- [ ] Windows setup and troubleshooting guide.

## M2 — Verified facility registry
- [ ] Database migrations and seed data.
- [ ] Facility/entrance CRUD.
- [ ] Owner onboarding and evidence submission.
- [ ] Human verification states and audit trail.
- [ ] Role-based access control.

## M3 — Driver discovery MVP
- [ ] Map/list of verified facilities.
- [ ] Spatial search and suitability filters.
- [ ] Facility details, access conditions and directions.
- [ ] Availability freshness/unknown states.
- [ ] Responsive accessible UX.

## M4 — Availability operations
- [ ] Manual operator updates.
- [ ] Provenance and freshness policy.
- [ ] Conflict handling and stale-data alerts.
- [ ] User reporting and operator resolution.

## M5 — IoT and CV pilots
- [ ] Device identity and secure MQTT ingestion.
- [ ] Sensor adapter and development simulator.
- [ ] Camera-zone configuration and evaluation dataset.
- [ ] Occupancy inference adapter and human validation.
- [ ] Monitoring, model evaluation and privacy review.

## M6 — Municipal analytics and scale
- [ ] Aggregated GIS utilization dashboard.
- [ ] Demand/trend analysis.
- [ ] Export controls and privacy thresholds.
- [ ] Load, security and resilience tests.
- [ ] Pilot readiness and deployment runbooks.

## Release gates
Code alone does not complete a milestone. Require tests, documentation, appropriate security review and reproducible verification. Hardware-dependent features must be tested on real devices before being called live.
