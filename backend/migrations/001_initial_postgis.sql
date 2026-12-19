BEGIN;

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS data_sources (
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
  status text NOT NULL DEFAULT 'pending_review'
    CHECK (status IN ('pending_review', 'approved', 'restricted', 'rejected')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS study_areas (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  area_type text NOT NULL CHECK (area_type IN ('city', 'ward', 'pilot', 'custom')),
  source_id uuid REFERENCES data_sources(id),
  source_feature_id text,
  boundary geometry(MultiPolygon, 4326) NOT NULL,
  observed_at timestamptz,
  verification_status text NOT NULL DEFAULT 'unverified'
    CHECK (verification_status IN ('unverified', 'in_review', 'verified', 'rejected')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_id, source_feature_id)
);
CREATE INDEX IF NOT EXISTS study_areas_boundary_gix
  ON study_areas USING gist (boundary);

CREATE TABLE IF NOT EXISTS road_segments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid NOT NULL REFERENCES data_sources(id),
  source_feature_id text,
  road_name text,
  road_class text,
  centerline geometry(LineString, 4326) NOT NULL,
  observed_at timestamptz,
  verification_status text NOT NULL DEFAULT 'unverified'
    CHECK (verification_status IN ('unverified', 'in_review', 'verified', 'rejected')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_id, source_feature_id)
);
CREATE INDEX IF NOT EXISTS road_segments_centerline_gix
  ON road_segments USING gist (centerline);

CREATE TABLE IF NOT EXISTS parking_facilities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid NOT NULL REFERENCES data_sources(id),
  source_feature_id text,
  name text,
  operator_name text,
  facility_type text NOT NULL DEFAULT 'other'
    CHECK (facility_type IN ('surface', 'garage', 'street', 'other')),
  capacity_total integer CHECK (capacity_total IS NULL OR capacity_total >= 0),
  geometry geometry(Geometry, 4326) NOT NULL,
  source_right_verified boolean NOT NULL DEFAULT false,
  operator_authorized boolean NOT NULL DEFAULT false,
  conditions_verified boolean NOT NULL DEFAULT false,
  legal_status text NOT NULL DEFAULT 'unknown'
    CHECK (legal_status IN ('unknown', 'pending_review', 'verified', 'rejected')),
  verification_status text NOT NULL DEFAULT 'unverified'
    CHECK (verification_status IN ('unverified', 'in_review', 'verified', 'rejected')),
  evidence jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(evidence) = 'array'),
  observed_at timestamptz,
  last_verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_id, source_feature_id),
  CHECK (
    verification_status <> 'verified'
    OR (
      source_right_verified = true
      AND operator_authorized = true
      AND conditions_verified = true
      AND jsonb_array_length(evidence) > 0
      AND last_verified_at IS NOT NULL
    )
  )
);
CREATE INDEX IF NOT EXISTS parking_facilities_geometry_gix
  ON parking_facilities USING gist (geometry);
CREATE INDEX IF NOT EXISTS parking_facilities_visibility_idx
  ON parking_facilities (verification_status, legal_status, operator_authorized);

CREATE TABLE IF NOT EXISTS land_parcels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid NOT NULL REFERENCES data_sources(id),
  source_feature_id text,
  parcel_reference text,
  land_use_code text,
  ownership_status text NOT NULL DEFAULT 'unknown'
    CHECK (ownership_status IN ('unknown', 'unverified', 'verified', 'disputed')),
  zoning_status text NOT NULL DEFAULT 'unknown'
    CHECK (zoning_status IN ('unknown', 'unverified', 'compatible', 'incompatible', 'conditional')),
  geometry geometry(MultiPolygon, 4326) NOT NULL,
  observed_at timestamptz,
  verification_status text NOT NULL DEFAULT 'unverified'
    CHECK (verification_status IN ('unverified', 'in_review', 'verified', 'rejected')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_id, source_feature_id)
);
CREATE INDEX IF NOT EXISTS land_parcels_geometry_gix
  ON land_parcels USING gist (geometry);

CREATE TABLE IF NOT EXISTS land_candidates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  study_area_id uuid REFERENCES study_areas(id),
  source_id uuid NOT NULL REFERENCES data_sources(id),
  parcel_id uuid REFERENCES land_parcels(id),
  candidate_geometry geometry(MultiPolygon, 4326) NOT NULL,
  detection_method text NOT NULL,
  model_name text,
  model_version text,
  model_confidence numeric(5,4)
    CHECK (model_confidence IS NULL OR model_confidence BETWEEN 0 AND 1),
  imagery_acquired_at timestamptz,
  detected_at timestamptz NOT NULL DEFAULT now(),
  review_status text NOT NULL DEFAULT 'unreviewed'
    CHECK (review_status IN (
      'unreviewed', 'queued', 'desk_review', 'field_review',
      'legal_review', 'accepted_for_study', 'rejected'
    )),
  ownership_status text NOT NULL DEFAULT 'unknown'
    CHECK (ownership_status IN ('unknown', 'unverified', 'verified', 'disputed')),
  zoning_status text NOT NULL DEFAULT 'unknown'
    CHECK (zoning_status IN ('unknown', 'unverified', 'compatible', 'incompatible', 'conditional')),
  operating_permission_status text NOT NULL DEFAULT 'unknown'
    CHECK (operating_permission_status IN ('unknown', 'pending_review', 'verified', 'rejected')),
  limitations jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(limitations) = 'array'),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS land_candidates_geometry_gix
  ON land_candidates USING gist (candidate_geometry);
CREATE INDEX IF NOT EXISTS land_candidates_review_idx
  ON land_candidates (review_status, detected_at DESC);

CREATE TABLE IF NOT EXISTS observations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_id uuid NOT NULL REFERENCES data_sources(id),
  subject_type text NOT NULL,
  subject_id uuid,
  observation_type text NOT NULL,
  observed_at timestamptz NOT NULL,
  value_numeric numeric,
  value_unit text,
  aggregate_only boolean NOT NULL DEFAULT true CHECK (aggregate_only = true),
  geometry geometry(Point, 4326),
  verification_status text NOT NULL DEFAULT 'unverified'
    CHECK (verification_status IN ('unverified', 'in_review', 'verified', 'rejected')),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS observations_geometry_gix
  ON observations USING gist (geometry);
CREATE INDEX IF NOT EXISTS observations_subject_time_idx
  ON observations (subject_type, subject_id, observed_at DESC);

CREATE TABLE IF NOT EXISTS candidate_reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  candidate_id uuid NOT NULL REFERENCES land_candidates(id),
  reviewer_id text NOT NULL,
  review_type text NOT NULL,
  decision text NOT NULL
    CHECK (decision IN ('pending', 'needs_evidence', 'accepted_for_study', 'rejected')),
  notes text,
  evidence jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(evidence) = 'array'),
  reviewed_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS candidate_reviews_candidate_time_idx
  ON candidate_reviews (candidate_id, reviewed_at DESC);

CREATE TABLE IF NOT EXISTS audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_id text NOT NULL,
  action text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid NOT NULL,
  before_state jsonb,
  after_state jsonb,
  occurred_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_events_entity_time_idx
  ON audit_events (entity_type, entity_id, occurred_at DESC);

COMMIT;
