# Geospatial Data Governance

## Four permissions that must never be conflated
1. **Data-use right:** permission to access, process, store, display and redistribute a dataset.
2. **Land ownership/title:** authoritative evidence of who owns or controls a parcel.
3. **Land-use/zoning permission:** planning designation and restrictions for a parcel.
4. **Parking-operation permission:** approvals and contracts required to construct, designate or operate parking.

A public map layer or satellite image proves none of the latter three.

## Required metadata
For every source and derived record, store source identifier, provider, licence/terms URL, attribution, access date, observation/capture date, spatial coverage, CRS, processing version, reviewer and permitted publication scope.

## Publication classes
- public_verified: all data-use and publication checks pass; facility authorization and conditions are verified.
- internal_restricted: usable only by approved staff under source terms.
- candidate_unverified: analytical output requiring review; never presented as an available parking site.
- demo_synthetic: synthetic fixture, explicitly labelled and excluded from factual analytics.
- rejected_or_expired: withheld from operational/public use.

## Parcel review
A parcel cannot be called legally available until authoritative title/ownership, land-use, access, environmental and municipal approvals are independently reviewed. Keep unknown states explicit. Maintain reviewer and audit record for each change.

## Privacy
Collect minimum necessary data. Avoid face recognition, plate recognition and individual movement tracking. Aggregate sensor/CCTV data requires written authorization, purpose limitation, retention limits, access control and privacy review.

## Operational controls
No scraping or access-control bypass. Respect provider terms, attribution and rate limits. Keep secrets out of source/client bundles. Log administrative changes and source refreshes. Preserve lineage for model-derived geometry. Provide correction and takedown workflows.
