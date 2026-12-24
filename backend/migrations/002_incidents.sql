-- PARKENEXEUS Incident Evidence Schema (Migration 002)
-- Execute ONLY as schema admin / migration owner (never as the runtime login).
-- Mirrors 001: FORCE RLS keyed on kernel current_user, separate non-owner
-- NOINHERIT NOBYPASSRLS runtime roles, no DDL/ownership grants to runtime,
-- append-only history, and no police contact / automated allegation objects.

BEGIN;

CREATE TABLE IF NOT EXISTS incident_reports (
  report_id TEXT PRIMARY KEY,
  problem_type TEXT NOT NULL CHECK (problem_type IN ('illegal_parking', 'blocked_access', 'double_parking', 'obstruction')),
  reporter_id TEXT NOT NULL REFERENCES users(user_id),
  reporter_org_id TEXT NOT NULL REFERENCES organizations(org_id),
  facility_id TEXT REFERENCES facility_registry(facility_id),
  latitude DOUBLE PRECISION NOT NULL CHECK (latitude >= -90 AND latitude <= 90),
  longitude DOUBLE PRECISION NOT NULL CHECK (longitude >= -180 AND longitude <= 180),
  accuracy_meters DOUBLE PRECISION NOT NULL CHECK (accuracy_meters >= 0 AND accuracy_meters <= 1000),
  description TEXT NOT NULL CHECK (char_length(description) BETWEEN 1 AND 2000),
  captured_at TIMESTAMPTZ NOT NULL,
  submitted_at TIMESTAMPTZ NOT NULL,
  geohash7 TEXT NOT NULL CHECK (geohash7 ~ '^[0-9bcdefghjkmnpqrstuvwxyz]{7}$'),
  review_status TEXT NOT NULL DEFAULT 'pending' CHECK (review_status IN ('pending', 'approved', 'rejected', 'duplicate')),
  reviewer_id TEXT REFERENCES users(user_id),
  reviewed_at TIMESTAMPTZ,
  review_reason TEXT CHECK (review_reason IS NULL OR char_length(review_reason) <= 1000),
  canonical_report_id TEXT REFERENCES incident_reports(report_id),
  created_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  CHECK (review_status = 'pending' OR reviewer_id IS NOT NULL),
  CHECK (review_status <> 'duplicate' OR canonical_report_id IS NOT NULL),
  CHECK (reviewer_id IS NULL OR reviewer_id <> reporter_id),
  CHECK (canonical_report_id IS NULL OR canonical_report_id <> report_id)
);

CREATE INDEX IF NOT EXISTS idx_incident_reports_dedup
  ON incident_reports (problem_type, geohash7, captured_at)
  WHERE review_status = 'approved';
CREATE INDEX IF NOT EXISTS idx_incident_reports_org
  ON incident_reports (reporter_org_id, submitted_at DESC);
CREATE INDEX IF NOT EXISTS idx_incident_reports_status
  ON incident_reports (review_status, submitted_at DESC);

CREATE TABLE IF NOT EXISTS incident_photos (
  photo_id TEXT PRIMARY KEY,
  report_id TEXT NOT NULL REFERENCES incident_reports(report_id),
  org_id TEXT NOT NULL REFERENCES organizations(org_id),
  sha256 CHAR(64) NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
  original_key TEXT NOT NULL CHECK (original_key ~ '^originals/[a-f0-9]{2}/[a-f0-9]{64}\.(jpg|png)$'),
  stored_bytes INTEGER NOT NULL CHECK (stored_bytes > 0 AND stored_bytes <= 10485760),
  width INTEGER NOT NULL CHECK (width >= 64 AND width <= 8192),
  height INTEGER NOT NULL CHECK (height >= 64 AND height <= 8192),
  redacted_key TEXT CHECK (redacted_key IS NULL OR redacted_key ~ '^redacted/[a-f0-9]{2}/[a-f0-9]{64}\.png$'),
  redacted_sha256 CHAR(64) CHECK (redacted_sha256 IS NULL OR redacted_sha256 ~ '^[a-f0-9]{64}$'),
  redacted_at TIMESTAMPTZ,
  redacted_by TEXT REFERENCES users(user_id),
  created_at TIMESTAMPTZ NOT NULL,
  UNIQUE (report_id, sha256),
  CHECK ((redacted_key IS NULL) = (redacted_sha256 IS NULL)),
  CHECK (redacted_key IS NULL OR (redacted_at IS NOT NULL AND redacted_by IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS idx_incident_photos_report ON incident_photos (report_id);

CREATE TABLE IF NOT EXISTS incident_redactions (
  redaction_id BIGSERIAL PRIMARY KEY,
  photo_id TEXT NOT NULL REFERENCES incident_photos(photo_id),
  org_id TEXT NOT NULL REFERENCES organizations(org_id),
  x DOUBLE PRECISION NOT NULL CHECK (x >= 0 AND x < 1),
  y DOUBLE PRECISION NOT NULL CHECK (y >= 0 AND y < 1),
  width DOUBLE PRECISION NOT NULL CHECK (width > 0 AND width <= 1),
  height DOUBLE PRECISION NOT NULL CHECK (height > 0 AND height <= 1),
  created_by TEXT NOT NULL REFERENCES users(user_id),
  created_at TIMESTAMPTZ NOT NULL,
  CHECK (x + width <= 1.000001),
  CHECK (y + height <= 1.000001)
);

CREATE INDEX IF NOT EXISTS idx_incident_redactions_photo ON incident_redactions (photo_id);

CREATE TABLE IF NOT EXISTS incident_history (
  history_id BIGSERIAL PRIMARY KEY,
  report_id TEXT NOT NULL REFERENCES incident_reports(report_id),
  org_id TEXT NOT NULL REFERENCES organizations(org_id),
  occurred_at TIMESTAMPTZ NOT NULL,
  event_type TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  detail JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE INDEX IF NOT EXISTS idx_incident_history_report ON incident_history (report_id, history_id);

-- History is append-only even for the migration owner.
CREATE OR REPLACE FUNCTION prevent_incident_history_mutation() RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'incident_history is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_incident_history_immutable ON incident_history;
CREATE TRIGGER trg_incident_history_immutable
  BEFORE UPDATE OR DELETE ON incident_history
  FOR EACH ROW EXECUTE FUNCTION prevent_incident_history_mutation();

ALTER TABLE incident_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE incident_reports FORCE ROW LEVEL SECURITY;
ALTER TABLE incident_photos ENABLE ROW LEVEL SECURITY;
ALTER TABLE incident_photos FORCE ROW LEVEL SECURITY;
ALTER TABLE incident_redactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE incident_redactions FORCE ROW LEVEL SECURITY;
ALTER TABLE incident_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE incident_history FORCE ROW LEVEL SECURITY;

-- Reports: tenant-scoped read for field roles; curators read across tenants.
DROP POLICY IF EXISTS incident_reports_select_iso ON incident_reports;
CREATE POLICY incident_reports_select_iso ON incident_reports FOR SELECT
  USING (
    current_user = 'parkenexeus_curator_rw'
    OR (
      current_user = 'parkenexeus_operator_rw'
      AND reporter_org_id = NULLIF(current_setting('app.current_org_id', true), '')
    )
  );

DROP POLICY IF EXISTS incident_reports_insert_reporter ON incident_reports;
CREATE POLICY incident_reports_insert_reporter ON incident_reports FOR INSERT
  WITH CHECK (
    current_user = 'parkenexeus_operator_rw'
    AND reporter_org_id = NULLIF(current_setting('app.current_org_id', true), '')
    AND reporter_id = NULLIF(current_setting('app.current_user_id', true), '')
    AND review_status = 'pending'
    AND reviewer_id IS NULL
    AND canonical_report_id IS NULL
  );

DROP POLICY IF EXISTS incident_reports_update_curator ON incident_reports;
CREATE POLICY incident_reports_update_curator ON incident_reports FOR UPDATE
  USING (current_user = 'parkenexeus_curator_rw')
  WITH CHECK (
    current_user = 'parkenexeus_curator_rw'
    AND reviewer_id IS NOT NULL
    AND reviewer_id <> reporter_id
  );

-- Photos: same tenant model; originals are only reachable through authenticated handlers.
DROP POLICY IF EXISTS incident_photos_select_iso ON incident_photos;
CREATE POLICY incident_photos_select_iso ON incident_photos FOR SELECT
  USING (
    current_user = 'parkenexeus_curator_rw'
    OR (
      current_user = 'parkenexeus_operator_rw'
      AND org_id = NULLIF(current_setting('app.current_org_id', true), '')
    )
  );

DROP POLICY IF EXISTS incident_photos_insert_reporter ON incident_photos;
CREATE POLICY incident_photos_insert_reporter ON incident_photos FOR INSERT
  WITH CHECK (
    current_user = 'parkenexeus_operator_rw'
    AND org_id = NULLIF(current_setting('app.current_org_id', true), '')
    AND redacted_key IS NULL
    AND EXISTS (
      SELECT 1 FROM incident_reports r
      WHERE r.report_id = incident_photos.report_id
        AND r.reporter_org_id = NULLIF(current_setting('app.current_org_id', true), '')
        AND r.review_status = 'pending'
    )
  );

DROP POLICY IF EXISTS incident_photos_update_curator ON incident_photos;
CREATE POLICY incident_photos_update_curator ON incident_photos FOR UPDATE
  USING (
    current_user = 'parkenexeus_curator_rw'
    AND EXISTS (
      SELECT 1 FROM incident_reports r
      WHERE r.report_id = incident_photos.report_id
        AND r.review_status = 'pending'
    )
  )
  WITH CHECK (
    current_user = 'parkenexeus_curator_rw'
    AND redacted_key IS NOT NULL
    AND redacted_sha256 IS NOT NULL
    AND redacted_at IS NOT NULL
    AND redacted_by = NULLIF(current_setting('app.current_user_id', true), '')
    AND EXISTS (
      SELECT 1 FROM incident_reports r
      WHERE r.report_id = incident_photos.report_id
        AND r.review_status = 'pending'
    )
  );

-- Redaction boxes are reviewer metadata. Reads remain available after review (the
-- export/detail need them), but insert/update/delete are restricted at the RLS layer
-- to a still-pending parent report - not just by application code.
DROP POLICY IF EXISTS incident_redactions_curator ON incident_redactions;
DROP POLICY IF EXISTS incident_redactions_select_curator ON incident_redactions;
DROP POLICY IF EXISTS incident_redactions_insert_pending ON incident_redactions;
DROP POLICY IF EXISTS incident_redactions_update_pending ON incident_redactions;
DROP POLICY IF EXISTS incident_redactions_delete_pending ON incident_redactions;

CREATE POLICY incident_redactions_select_curator ON incident_redactions FOR SELECT
  USING (current_user = 'parkenexeus_curator_rw');

CREATE POLICY incident_redactions_insert_pending ON incident_redactions FOR INSERT
  WITH CHECK (
    current_user = 'parkenexeus_curator_rw'
    AND EXISTS (
      SELECT 1
      FROM incident_photos p
      JOIN incident_reports r ON r.report_id = p.report_id
      WHERE p.photo_id = incident_redactions.photo_id
        AND r.review_status = 'pending'
    )
  );

CREATE POLICY incident_redactions_update_pending ON incident_redactions FOR UPDATE
  USING (
    current_user = 'parkenexeus_curator_rw'
    AND EXISTS (
      SELECT 1
      FROM incident_photos p
      JOIN incident_reports r ON r.report_id = p.report_id
      WHERE p.photo_id = incident_redactions.photo_id
        AND r.review_status = 'pending'
    )
  )
  WITH CHECK (
    current_user = 'parkenexeus_curator_rw'
    AND EXISTS (
      SELECT 1
      FROM incident_photos p
      JOIN incident_reports r ON r.report_id = p.report_id
      WHERE p.photo_id = incident_redactions.photo_id
        AND r.review_status = 'pending'
    )
  );

CREATE POLICY incident_redactions_delete_pending ON incident_redactions FOR DELETE
  USING (
    current_user = 'parkenexeus_curator_rw'
    AND EXISTS (
      SELECT 1
      FROM incident_photos p
      JOIN incident_reports r ON r.report_id = p.report_id
      WHERE p.photo_id = incident_redactions.photo_id
        AND r.review_status = 'pending'
    )
  );

-- History: readable per tenant; insert-only (no update/delete policy or grant).
DROP POLICY IF EXISTS incident_history_select_iso ON incident_history;
CREATE POLICY incident_history_select_iso ON incident_history FOR SELECT
  USING (
    current_user = 'parkenexeus_curator_rw'
    OR (
      current_user = 'parkenexeus_operator_rw'
      AND org_id = NULLIF(current_setting('app.current_org_id', true), '')
    )
  );

DROP POLICY IF EXISTS incident_history_insert_iso ON incident_history;
CREATE POLICY incident_history_insert_iso ON incident_history FOR INSERT
  WITH CHECK (
    current_user = 'parkenexeus_curator_rw'
    OR (
      current_user = 'parkenexeus_operator_rw'
      AND org_id = NULLIF(current_setting('app.current_org_id', true), '')
    )
  );

REVOKE ALL ON incident_reports, incident_photos, incident_redactions, incident_history FROM PUBLIC;
REVOKE ALL ON SEQUENCE incident_redactions_redaction_id_seq, incident_history_history_id_seq FROM PUBLIC;
REVOKE ALL ON FUNCTION prevent_incident_history_mutation() FROM PUBLIC;

GRANT SELECT, INSERT ON incident_reports TO parkenexeus_operator_rw;
GRANT SELECT ON incident_reports TO parkenexeus_curator_rw;
GRANT UPDATE (review_status, reviewer_id, reviewed_at, review_reason, canonical_report_id, updated_at)
  ON incident_reports TO parkenexeus_curator_rw;

GRANT SELECT, INSERT ON incident_photos TO parkenexeus_operator_rw;
GRANT SELECT ON incident_photos TO parkenexeus_curator_rw;
GRANT UPDATE (redacted_key, redacted_sha256, redacted_at, redacted_by)
  ON incident_photos TO parkenexeus_curator_rw;

GRANT SELECT, INSERT ON incident_redactions TO parkenexeus_curator_rw;
GRANT USAGE ON SEQUENCE incident_redactions_redaction_id_seq TO parkenexeus_curator_rw;

GRANT SELECT, INSERT ON incident_history TO parkenexeus_operator_rw, parkenexeus_curator_rw;
GRANT USAGE ON SEQUENCE incident_history_history_id_seq TO parkenexeus_operator_rw, parkenexeus_curator_rw;

COMMIT;
