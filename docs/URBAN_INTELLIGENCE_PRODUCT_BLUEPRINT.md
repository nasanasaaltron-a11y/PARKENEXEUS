# PARKENEXEUS Urban Intelligence Product Blueprint

**Status:** Working product direction, 19 December 2026  
**Pilot geography:** Nagpur, Maharashtra

## Product vision
PARKENEXEUS is an urban parking and mobility intelligence platform connecting public parking discovery, municipal planning intelligence and operator workflows through one evidence-first geospatial platform.

### Product surfaces
1. **Discover** — public discovery of verified parking facilities, conditions, pricing references and freshness.
2. **Intelligence** — municipal/enterprise workspace for parking supply gaps, traffic friction, candidate parcels and demand patterns.
3. **Enterprise** — controlled workflows for operators and authorized public-sector teams: facility records, evidence review, audit trails and exports.

## Intelligence model
- **Existing facility:** supported by a reliable source and current verification.
- **Potential parcel:** imagery/geospatial candidate that may be vacant or underused; not proof of availability, ownership or permission.
- **Parking gap:** analytical estimate based on documented supply and demand inputs, with time window and confidence.
- **Traffic friction:** road congestion/obstruction evidence, distinct from parking occupancy.
- **Verified opportunity:** candidate that passed field, legal, ownership, zoning, access, environmental and operating-permission checks.

## Evidence and confidence
Every material claim carries source/provider, source URL or dataset identifier, licence/terms and attribution, geometry/CRS, capture date, ingestion time, last verification, confidence, methodology version, reviewer, review status, audit history and limitations. Confidence is not legal permission.

## Initial pilot
Start with a controlled Nagpur pilot. Sitabuldi and Itwari are proposed study areas only; confirm ward boundaries, data coverage and permissions before presenting findings as facts.

## Non-goals for the first intelligence release
- No automated declaration that a plot is legally available.
- No property ownership inference from satellite imagery.
- No fabricated live occupancy or traffic counts.
- No unlicensed imagery, map tiles or scraped parking listings.
- No face recognition or personal vehicle tracking.
- No booking/payment flow until operator and compliance requirements are approved.

## Release gates
1. Data source and usage rights reviewed.
2. Geometry and timestamps validated.
3. Model outputs labelled as candidates with limitations.
4. Human field review recorded.
5. Ownership/title, zoning, construction and operating permissions checked independently before actionable claims.
6. Accessibility, security, performance and mobile QA passed.
7. Preview deployment reviewed before production promotion.
