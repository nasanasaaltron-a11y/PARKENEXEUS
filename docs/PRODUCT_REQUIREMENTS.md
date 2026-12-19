# Product Requirements Document

**Product:** PARKENEXEUS  
**Problem focus:** Hidden Parking in Nagpur's Side Lanes  
**Status:** Initial baseline; validate with field research and stakeholders.

## Problem and vision
Drivers may miss lesser-known parking because information is fragmented, signage is weak, and availability, pricing or access conditions are unclear. Legitimate capacity can remain underused while busy streets experience avoidable circulation. PARKENEXEUS will discover, map, verify and manage hidden or underutilized **authorized** parking using GIS, operational data, optional IoT sensors, computer-vision signals and human review.

## Users and jobs
- **Drivers:** find legal, suitable parking; compare fees, hours, restrictions and walking distance; see freshness of availability; navigate to a verified entrance; report errors.
- **Owners/operators:** submit facilities and authorization evidence; define entrances, capacity, vehicle types, hours and pricing; update availability; inspect operational history.
- **Municipal authorities:** review verified inventory; view aggregated utilization, demand and congestion; investigate candidate underused spaces.
- **Verifiers/admins:** review evidence; approve, reject, suspend or expire listings; investigate reports and conflicting/stale data.

## Product principles
1. Authorization before discovery.
2. Evidence and provenance before certainty.
3. AI assists but does not make legal determinations.
4. Privacy by design; no face recognition.
5. Accessible, low-bandwidth-capable UX.
6. Build an end-to-end foundation before hardware/ML complexity.

## Functional requirements
- **FR-01 Discovery:** spatial search and filters for distance, price, hours, vehicle compatibility, accessibility and verification.
- **FR-02 Details:** facility, entrance, capacity, pricing, rules, directions, verification and last availability update.
- **FR-03 Owner onboarding:** submit details and authorization evidence; new submissions remain pending.
- **FR-04 Verification:** pending/approved/rejected/suspended/expired states with reviewer, timestamps and reason.
- **FR-05 Availability:** manual updates first; extensible IoT/CV observations with source, timestamp and quality.
- **FR-06 Uncertainty:** stale or conflicting signals must display unknown/uncertain, never fabricated free-space counts.
- **FR-07 Reports:** incorrect details, blocked access, unsafe conditions and inaccurate availability.
- **FR-08 Analytics:** role-restricted inventory, occupancy, freshness and aggregated demand.
- **FR-09 Audit:** record sensitive administrative and facility changes.
- **FR-10 Navigation:** route to an approved entrance, not just a facility centroid.

## Non-functional requirements
Secure authentication and server-side role checks; input validation; encrypted transport; secrets excluded from Git; migrations; reproducible setup; structured logs and health checks; automated tests; responsive accessible UI; explicit retention policies; graceful behavior during map/network/device outages.

## Availability semantics
Store source, observed and received timestamps, free/occupied counts where supported, quality/confidence, freshness and reconciliation state. User-facing states: Available, Limited, Full, Unknown and Out of date. Thresholds must be configurable and validated in pilots.

## Initial exclusions
- AI-only legal approval of a space.
- Face recognition or identity inference from CCTV.
- Unverified roadside/side-lane spaces presented as public parking.
- Production payment processing before booking/refund/compliance scope is defined.
- Claims of live sensor coverage before real devices are tested.

## Success measures
Measure verified-listing share, evidence completeness, review turnaround, availability freshness, source disagreement, search-to-navigation conversion, owner update activity, consent-based search-time reduction, and privacy/security incidents. Establish baselines during a pilot.

## Open validation
Nagpur authorization process; evidence types and reviewer responsibilities; pilot wards and field-survey method; vehicle/accessibility taxonomy; booking/payment scope; data retention, consent and applicable legal requirements.
