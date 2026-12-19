# PostGIS migration workflow

**Status:** Migration authored, not applied. No database provider, credentials, or production database connection is configured in this repository.

## Migration

Apply migrations in ascending numeric order:

- `001_initial_postgis.sql`: creates the source catalogue, study areas, roads, parking facilities, land parcels, potential land candidates, aggregate observations, candidate reviews, and audit events.

The migration requires a PostgreSQL role permitted to create the `postgis` and `pgcrypto` extensions. Confirm extension availability with the selected managed database provider before applying it.

## Safety model

- No records are seeded. In particular, no synthetic fixture is inserted into production tables.
- All facility authorization flags default to false. A facility cannot be marked verified unless source rights, operator authorization, operating conditions, evidence and a verification timestamp are present.
- Ownership, zoning and permission to operate parking are separate fields and default to unknown.
- Land-candidate rows represent potential candidates only. They do not establish vacancy, title, legal availability, development permission or operating permission.
- Observations are aggregate-only. The database check prevents individual-level observation rows from being marked as non-aggregate.
- Candidate and parcel review endpoints must be protected by authenticated reviewer roles before they are exposed. This migration intentionally does not create permissive public policies or invent an authentication provider.
- Public facility queries must filter for verified records, all authorization flags, evidence and a current verification timestamp. Do not expose candidate-review or audit tables through public routes.

## Apply (only after a database is selected)

1. Provision a PostgreSQL database with a supported PostGIS extension.
2. Create a dedicated application role with least-privilege grants. Keep migration credentials separate from runtime credentials.
3. Configure the database connection string as a server-only secret in the deployment environment. Never use a `NEXT_PUBLIC_*` variable for database credentials.
4. Back up the database and apply the migration through a reviewed migration runner or `psql`.
5. Verify extensions, table definitions, geometry SRIDs, GiST indexes and constraints.
6. Configure role-based access controls and audit retention before loading any real parcel, operator or observation data.
7. Only ingest datasets after source terms, commercial use, redistribution rights and attribution have been reviewed.

## Geospatial correctness

- GeoJSON interchange uses longitude, latitude in EPSG:4326.
- Do not calculate parcel areas in degrees. Transform geometries to an appropriate local projected CRS for area, distance and engineering calculations.
- Keep original source geometry, source identifiers, source timestamps and retrieval provenance.
- Treat missing ownership, zoning, source rights and operating permissions as unknown, never as approval.

## Not included

This migration does not provision a cloud database, set deployment secrets, create user accounts, enable authentication, import municipal records, or turn AI-detected land into confirmed available land. Those require an approved provider, credentials, source permissions and operational review.
