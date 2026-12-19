# AI Land Intelligence — Functional Specification

**Status:** Prototype specification; no trained model or verified parcel dataset is claimed to exist.

## Objective
Surface **potential parking-site candidates** and explain the evidence behind each candidate. This is decision support, not a land-availability oracle.

## Inputs
- Licensed satellite/aerial imagery with acquisition date, resolution and permitted use.
- Official ward/municipal boundaries and parcel/cadastral geometry where authorized.
- Road network, access points and road hierarchy from an approved source.
- Verified existing parking facilities and capacity/operating conditions.
- Land-use/zoning, flood/drainage and environmental constraints from authorized records.
- Demand observations: manual surveys, operator feeds or approved aggregate counts, each with method and time window.

## Processing stages
1. Validate source licence, attribution, coverage, date and coordinate reference system.
2. Normalize geometries into a spatial database (target: PostGIS).
3. Generate candidate land-cover/underutilization polygons from imagery.
4. Intersect candidates with parcel/ward/road/constraint layers.
5. Estimate parking demand gap independently from traffic congestion.
6. Calculate explainable suitability indicators.
7. Queue candidates for field verification and legal review.
8. Publish only review states and evidence allowed for the viewer's role.

## Candidate attributes
Candidate ID and polygon geometry; study area/ward; approximate area and geometry quality; imagery source, resolution, acquisition date and licence; model/version, class probabilities and confidence; road access evidence; nearby verified supply and documented demand window; known constraints and unknowns; suitability component scores/weights; field-review status, reviewer and observation date; ownership, zoning and operating-permission status as separate fields, unknown by default.

## Suitability framework
Display component indicators rather than an opaque single score: demand evidence; road access and network connectivity; usable area and shape; land-use compatibility; flood/drainage/environmental constraints; proximity to existing supply; implementation and operating constraints.

A weighted composite may be shown only when weights, missing-data handling and methodology version are visible. Missing evidence must lower confidence, not silently become positive.

## Human review states
detected → desk_review → field_review_required → legal_review_required → verified_candidate or rejected.

A verified candidate still does not mean permission to build or operate parking. Ownership/title, zoning, construction and operating permissions are independent approvals.

## Model evaluation
Maintain a geographically separated validation set; measure precision/recall by land-cover class and ward; track false positives from shadows, construction sites, rooftops, vegetation and temporary uses; record imagery age and seasonal effects; require human review before decisions. Synthetic demo polygons are never evidence of real available land.

## Safety and privacy
No face recognition, number-plate identification or individual movement histories. CCTV, if later approved, is restricted to privacy-preserving aggregate counts with formal authorization, purpose limitation and data minimization.
