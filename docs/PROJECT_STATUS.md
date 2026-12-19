# PARKENEXEUS — Project Status

**Status:** Feature development in progress; production release intentionally deferred.
**Last updated:** 2026-12-19
**Repository:** `nasanasaaltron-a11y/PARKENEXEUS`

## Production baseline

The existing production baseline is the earlier Discover MVP. Production does not include the unmerged feature branches described below. Vercel production remains separate from feature preview deployments.

## Current feature preview

- Discover: responsive search/filter interface, API-backed facility results, coordinate-based MapLibre map centred on Nagpur.
- Intelligence: read-only geospatial workspace, OpenFreeMap basemap, OSM-derived context clearly labelled as community-mapped and unverified, source catalogue, study-area map focus controls.
- Enterprise: informational partner page for parking operators, institutions and municipal/planning stakeholders.
- API: same-origin health, facility list and detail endpoints backed by static JSON snapshots.
- Governance: public records fail closed unless source-use rights, operator authorization, verified conditions and evidence are present.
- Demo fixtures: five synthetic records, explicitly opt-in and visibly labelled; they are not real Nagpur inventory.

## Verified preview evidence

- Latest Discovery map preview deployment: `dpl_GiwAqKynLGfj9AoVKqaxP1UjmLDC`, READY.
- Preview routes `/` and `/intelligence`: HTTP 200.
- `/api/health`: HTTP 200.
- `/api/facilities`: HTTP 200, empty licensed inventory by design.
- `/api/facilities?includeDemo=true`: HTTP 200, five synthetic fixtures.
- Runtime error/fatal query for the checked 30-minute window: no records returned.

The above verification is for the prior Discovery-map branch. New Enterprise and Intelligence changes on `feat/enterprise-and-intelligence-workspaces` still require a fresh preview build and QA.

## Not connected / not complete

- No verified licensed parking inventory or operator onboarding workflow.
- No database provider, credentials or applied PostGIS migration.
- No user authentication, organisation roles, admin review queue or audit UI.
- No live parking availability, sensor/IoT feeds, traffic observations or municipal integrations.
- No licensed satellite imagery, parcel/ownership/zoning records or AI land-candidate pipeline.
- No production browser test of all interactive map states and mobile breakpoints.
- No production deployment of the current feature branch.

## Release policy

Do not merge feature branches into `main` or promote a production deployment until the owner explicitly authorises release and the relevant data, security, privacy, accessibility and operational gates have passed.
