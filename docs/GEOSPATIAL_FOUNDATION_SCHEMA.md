# Geospatial Foundation Schema Proposal

**Status:** Design proposal only. No production database or migration has been changed.

## Principles
- All spatial data carries source, licence/terms, attribution, observation time, retrieval time and verification status.
- Store geometry in EPSG:4326 for interchange. Use an appropriate projected CRS for area calculations; never calculate parcel area in square degrees.
- Keep ownership, zoning/land-use permission and permission to operate parking as separate statuses.
- AI-detected land is a potential candidate only, never proof of vacancy, ownership or legal availability.
- Candidate review data is restricted to authorised roles. Public facility APIs expose verified and operator-authorised facilities only.
- Traffic observations should be aggregate and privacy-preserving. Do not collect face, plate or individual movement histories.

## Proposed entities

| Table | Main fields | Spatial type |
|---|---|---|
| `data_sources` | provider, dataset, licence, terms URL, attribution, permitted use, commercial/redistribution permissions, review status | None |
| `study_areas` | name, type (city/ward/pilot), source, observed date, verification status | MultiPolygon |
| `road_segments` | source ID, road name/class, access restrictions, observation date | LineString |
| `parking_facilities` | source ID, operator, facility type, capacity, pricing, operator authorisation, legal status, verification status | Point/Polygon |
| `land_parcels` | source ID, parcel reference, land-use code, ownership status, zoning status, verification status | MultiPolygon |
| `land_candidates` | detection method, model/version/confidence, imagery date, parcel link, separate legal-review statuses, review state | MultiPolygon |
| `observations` | subject, observation type/time, aggregate numeric value/unit, source, verification status | Point |
| `candidate_reviews` | candidate, reviewer role, review type, decision, notes, evidence references, timestamp | None |
| `audit_events` | actor, action, entity, before/after state, timestamp | None |

## Core PostgreSQL / PostGIS draft

```sql
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE data_sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_name text NOT NULL,
  dataset_name text NOT NULL,
  source_url text,
  licence_name text,
  licence_url text,
  attribution_text text,
  permitted_use text NOT NULL,
  commercial_use_allowed boolean,
  redistribution_allowed boolean,
  terms_reviewed_at timestamptz,
  status text NOT NULL CHECK (status IN ('pending_review','approved','restricted','rejected')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE study_areas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  area_type text NOT NULL CHECK (area_type IN ('city','ward','pilot','custom')),
  source_id uuid REFERENCES data_sources(id),
  source_feature_id text,
  boundary geometry(MultiPolygon,4326) NOT NULL,
  observed_at timestamptz,
  verification_status text NOT NULL DEFAULT 'unverified'
    CHECK (verification_status IN ('unverified','in_review','verified','rejected')),
  UNIQUE(source_id, source_feature_id)
);
CREATE INDEX study_areas_boundary_gix ON study_areas USING gist(boundary);

CREATE TABLE road_segments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid NOT NULL REFERENCES data_sources(id),
  source_feature_id text,
  road_name text,
  road_class text,
  centerline geometry(LineString,4326) NOT NULL,
  observed_at timestamptz,
  verification_status text NOT NULL DEFAULT 'unverified'
    CHECK (verification_status IN ('unverified','in_review','verified','rejected')),
  UNIQUE(source_id, source_feature_id)
);
CREATE INDEX road_segments_centerline_gix ON road_segments USING gist(centerline);

CREATE TABLE parking_facilities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid NOT NULL REFERENCES data_sources(id),
  source_feature_id text,
  name text,
  operator_name text,
  facility_type text,
  capacity_total integer CHECK (capacity_total IS NULL OR capacity_total >= 0),
  geometry geometry(Geometry,4326) NOT NULL,
  operator_authorized boolean NOT NULL DEFAULT false,
  legal_status text NOT NULL DEFAULT 'unknown'
    CHECK (legal_status IN ('unknown','pending_review','verified','rejected')),
  verification_status text NOT NULL DEFAULT 'unverified'
    CHECK (verification_status IN ('unverified','in_review','verified','rejected')),
  observed_at timestamptz,
  last_verified_at timestamptz,
  UNIQUE(source_id, source_feature_id)
);
CREATE INDEX parking_facilities_geometry_gix ON parking_facilities USING gist(geometry);

CREATE TABLE land_parcels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid NOT NULL REFERENCES data_sources(id),
  source_feature_id text,
  parcel_reference text,
  land_use_code text,
  ownership_status text NOT NULL DEFAULT 'unknown',
  zoning_status text NOT NULL DEFAULT 'unknown',
  geometry geometry(MultiPolygon,4326) NOT NULL,
  observed_at timestamptz,
  verification_status text NOT NULL DEFAULT 'unverified',
  UNIQUE(source_id, source_feature_id)
);
CREATE INDEX land_parcels_geometry_gix ON land_parcels USING gist(geometry);

CREATE TABLE land_candidates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  study_area_id uuid REFERENCES study_areas(id),
  source_id uuid NOT NULL REFERENCES data_sources(id),
  parcel_id uuid REFERENCES land_parcels(id),
  candidate_geometry geometry(MultiPolygon,4326) NOT NULL,
  detection_method text NOT NULL,
  model_name text,
  model_version text,
  model_confidence numeric(5,4) CHECK (model_confidence BETWEEN 0 AND 1),
  imagery_acquired_at timestamptz,
  detected_at timestamptz NOT NULL DEFAULT now(),
  review_status text NOT NULL DEFAULT 'unreviewed'
    CHECK (review_status IN ('unreviewed','queued','field_review','legal_review','accepted_for_study','rejected')),
  ownership_status text NOT NULL DEFAULT 'unknown',
  zoning_status text NOT NULL DEFAULT 'unknown',
  operating_permission_status text NOT NULL DEFAULT 'unknown',
  limitations jsonb NOT NULL DEFAULT '[]'::jsonb
);
CREATE INDEX land_candidates_geometry_gix ON land_candidates USING gist(candidate_geometry);
CREATE INDEX land_candidates_review_idx ON land_candidates(review_status, detected_at DESC);

CREATE TABLE observations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid NOT NULL REFERENCES data_sources(id),
  subject_type text NOT NULL,
  subject_id uuid,
  observation_type text NOT NULL,
  observed_at timestamptz NOT NULL,
  value_numeric numeric,
  value_unit text,
  aggregate_only boolean NOT NULL DEFAULT true,
  geometry geometry(Point,4326),
  verification_status text NOT NULL DEFAULT 'unverified'
);
CREATE INDEX observations_geometry_gix ON observations USING gist(geometry);
CREATE INDEX observations_subject_time_idx ON observations(subject_type,subject_id,observed_at DESC);

CREATE TABLE candidate_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id uuid NOT NULL REFERENCES land_candidates(id),
  reviewer_id text NOT NULL,
  review_type text NOT NULL,
  decision text NOT NULL CHECK (decision IN ('pending','needs_evidence','accepted_for_study','rejected')),
  notes text,
  evidence jsonb NOT NULL DEFAULT '[]'::jsonb,
  reviewed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX candidate_reviews_candidate_time_idx ON candidate_reviews(candidate_id,reviewed_at DESC);

CREATE TABLE audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id text NOT NULL,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  before_state jsonb,
  after_state jsonb,
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_events_entity_time_idx ON audit_events(entity_type,entity_id,occurred_at DESC);
```

## API contract outline

All routes are versioned under `/api/v1`. GeoJSON uses longitude, latitude coordinate order.

| Method | Endpoint | Access |
|---|---|---|
| GET | `/study-areas` | Public only for approved boundaries |
| GET | `/map/features?bbox=...&layers=...` | Layer-specific permissions |
| GET | `/parking-facilities` | Verified, operator-authorised facilities only |
| GET | `/land-candidates` | Authenticated reviewer roles |
| GET | `/land-candidates/{id}` | Reviewer role; include provenance and limitations |
| POST | `/land-candidates/{id}/reviews` | Reviewer role; append review and audit event |
| GET | `/observations` | Approved aggregate observations |
| GET | `/data-sources` | Approved source catalogue and attribution |

Each map feature should include `id`, `featureType`, `geometry`, `sourceId`, `sourceName`, `attribution`, `observedAt`, `retrievedAt` and `verificationStatus`. Include confidence only when the model score has a documented meaning. Candidate data must never be included in the public verified-facility layer.

## Spatial query rules
- Use GiST indexes and `ST_Intersects` for viewport queries.
- Use `ST_DWithin` with geography casts or an appropriate projected CRS for metre-based proximity.
- For planning-grade parcel area, transform to a suitable local projected CRS and record the method.
- Keep original source geometry immutable and trace derived geometry to its source/version.

## Before production
1. Confirm database host, backups, access roles and secret management.
2. Review each source's commercial use, redistribution and attribution terms.
3. Confirm legal access for cadastral, zoning and municipal records.
4. Add migration rollback, schema validation and integration tests.
5. Validate geometry validity, CRS and source identifier uniqueness.
6. Run human field verification before publishing facilities or land suitability conclusions.

**This document is a proposal. No migration has been executed.**
