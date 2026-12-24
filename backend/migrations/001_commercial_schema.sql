-- PARKENEXEUS Production Transactional PostgreSQL Schema (Migration 001)
-- Execute ONLY as schema admin / migration owner (never as runtime login).
-- Enforces:
-- - Separate admin migration ownership vs dedicated non-owner NOBYPASSRLS NOINHERIT runtime roles
-- - Unspoofable kernel `current_user` role checks in FORCE ROW LEVEL SECURITY policies
-- - SECURITY DEFINER narrow entrypoints for token auth, active verification read, and append-only audit
-- - Registry-tracked revision history, unique active curator approvals, replay nonces, capacity checks

BEGIN;

CREATE TABLE IF NOT EXISTS organizations (
  org_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('operator', 'municipal', 'curator')),
  status TEXT NOT NULL CHECK (status IN ('active', 'suspended')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
  user_id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(org_id),
  role TEXT NOT NULL CHECK (role IN ('operator', 'curator', 'admin')),
  display_name TEXT NOT NULL,
  token_sha256 CHAR(64) NOT NULL UNIQUE,
  status TEXT NOT NULL CHECK (status IN ('active', 'disabled')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS facility_registry (
  facility_id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(org_id),
  current_revision_number INTEGER NOT NULL CHECK (current_revision_number >= 1),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS facility_submissions (
  submission_id TEXT PRIMARY KEY,
  org_id TEXT NOT NULL REFERENCES organizations(org_id),
  facility_id TEXT NOT NULL REFERENCES facility_registry(facility_id),
  submitted_by TEXT NOT NULL REFERENCES users(user_id),
  source_id TEXT NOT NULL,
  source_revision TEXT NOT NULL,
  revision_number INTEGER NOT NULL CHECK (revision_number >= 1),
  status TEXT NOT NULL CHECK (status IN ('draft', 'pending_review', 'approved', 'rejected', 'revoked')),
  approved_capacity INTEGER CHECK (approved_capacity IS NULL OR approved_capacity >= 0),
  record_json JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (facility_id, revision_number),
  UNIQUE (facility_id, source_revision)
);

CREATE TABLE IF NOT EXISTS facility_evidence (
  evidence_id TEXT PRIMARY KEY,
  submission_id TEXT NOT NULL REFERENCES facility_submissions(submission_id),
  org_id TEXT NOT NULL REFERENCES organizations(org_id),
  facility_id TEXT NOT NULL,
  revision_number INTEGER NOT NULL,
  evidence_type TEXT NOT NULL,
  private_reference TEXT NOT NULL,
  public_citation TEXT,
  created_by TEXT NOT NULL REFERENCES users(user_id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  FOREIGN KEY (facility_id, revision_number)
    REFERENCES facility_submissions(facility_id, revision_number)
);

CREATE TABLE IF NOT EXISTS curator_authorizations (
  auth_id TEXT PRIMARY KEY,
  facility_id TEXT NOT NULL REFERENCES facility_registry(facility_id),
  org_id TEXT NOT NULL REFERENCES organizations(org_id),
  source_id TEXT NOT NULL,
  source_revision TEXT NOT NULL,
  revision_number INTEGER NOT NULL,
  approved_digest CHAR(64) NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('approved', 'rejected', 'revoked')),
  source_right BOOLEAN NOT NULL,
  operator_authorization BOOLEAN NOT NULL,
  conditions_verified BOOLEAN NOT NULL,
  public_evidence JSONB NOT NULL DEFAULT '[]'::jsonb,
  verified_at TIMESTAMPTZ NOT NULL,
  reviewed_by TEXT NOT NULL REFERENCES users(user_id),
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  revoked_by TEXT REFERENCES users(user_id),
  superseded_at TIMESTAMPTZ,
  reason TEXT,
  signature CHAR(64) NOT NULL,
  FOREIGN KEY (facility_id, revision_number)
    REFERENCES facility_submissions(facility_id, revision_number)
);

-- At most one active non-revoked, non-superseded approval per facility
CREATE UNIQUE INDEX IF NOT EXISTS idx_unique_active_approval
  ON curator_authorizations (facility_id)
  WHERE decision = 'approved' AND revoked_at IS NULL AND superseded_at IS NULL;

CREATE TABLE IF NOT EXISTS occupancy_observations (
  obs_id TEXT PRIMARY KEY,
  facility_id TEXT NOT NULL REFERENCES facility_registry(facility_id),
  org_id TEXT NOT NULL REFERENCES organizations(org_id),
  auth_id TEXT NOT NULL REFERENCES curator_authorizations(auth_id),
  source_revision TEXT NOT NULL,
  revision_number INTEGER NOT NULL,
  approved_digest CHAR(64) NOT NULL,
  spaces_free INTEGER NOT NULL CHECK (spaces_free >= 0),
  spaces_total INTEGER CHECK (spaces_total IS NULL OR (spaces_total >= 0 AND spaces_free <= spaces_total)),
  feed_source TEXT NOT NULL,
  observed_at TIMESTAMPTZ NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  recorded_by TEXT NOT NULL REFERENCES users(user_id),
  authorized BOOLEAN NOT NULL DEFAULT TRUE,
  UNIQUE (facility_id, auth_id, observed_at)
);

CREATE TABLE IF NOT EXISTS request_nonces (
  actor_id TEXT NOT NULL REFERENCES users(user_id),
  nonce TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (actor_id, nonce)
);

CREATE TABLE IF NOT EXISTS audit_log (
  seq BIGSERIAL PRIMARY KEY,
  event_id UUID NOT NULL UNIQUE,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  event_type TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  org_id TEXT,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  prev_hash CHAR(64) NOT NULL,
  entry_hash CHAR(64) NOT NULL,
  detail JSONB NOT NULL DEFAULT '{}'::jsonb
);

-- Enforce append-only audit_log
CREATE OR REPLACE FUNCTION prevent_audit_mutation() RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_log_immutable ON audit_log;
CREATE TRIGGER trg_audit_log_immutable
  BEFORE UPDATE OR DELETE ON audit_log
  FOR EACH ROW EXECUTE FUNCTION prevent_audit_mutation();

-- Restricted least-privileged non-bypass group roles. They are NOLOGIN group roles:
-- the runtime login must be a separate NOINHERIT non-owner login (verified per transaction).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'parkenexeus_public_ro') THEN
    CREATE ROLE parkenexeus_public_ro NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'parkenexeus_auth_ro') THEN
    CREATE ROLE parkenexeus_auth_ro NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'parkenexeus_verifier_ro') THEN
    CREATE ROLE parkenexeus_verifier_ro NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'parkenexeus_operator_rw') THEN
    CREATE ROLE parkenexeus_operator_rw NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'parkenexeus_curator_rw') THEN
    CREATE ROLE parkenexeus_curator_rw NOLOGIN;
  END IF;
END $$;

-- Re-assert least privilege even when a role already existed with weaker attributes.
ALTER ROLE parkenexeus_public_ro NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS NOREPLICATION;
ALTER ROLE parkenexeus_auth_ro NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS NOREPLICATION;
ALTER ROLE parkenexeus_verifier_ro NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS NOREPLICATION;
ALTER ROLE parkenexeus_operator_rw NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS NOREPLICATION;
ALTER ROLE parkenexeus_curator_rw NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS NOREPLICATION;

-- Narrow SECURITY DEFINER token-hash lookup so runtime & operators have ZERO raw table access to `users`
CREATE OR REPLACE FUNCTION resolve_user_by_token_hash(p_token_sha256 CHAR(64))
RETURNS TABLE (
  user_id TEXT,
  org_id TEXT,
  role TEXT,
  display_name TEXT,
  token_sha256 CHAR(64),
  status TEXT,
  org_name TEXT,
  org_status TEXT
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT
    u.user_id,
    u.org_id,
    u.role,
    u.display_name,
    u.token_sha256,
    u.status,
    o.name AS org_name,
    o.status AS org_status
  FROM users u
  JOIN organizations o ON o.org_id = u.org_id
  WHERE u.token_sha256 = p_token_sha256
  LIMIT 1;
$$;

-- Narrow SECURITY DEFINER verification read returning ONLY approved active signed bundles (zero drafts/evidence/users)
CREATE OR REPLACE FUNCTION get_active_signed_verifications()
RETURNS TABLE (
  facility_id TEXT,
  org_id TEXT,
  source_id TEXT,
  source_revision TEXT,
  revision_number INTEGER,
  approved_capacity INTEGER,
  record_json JSONB,
  auth_id TEXT,
  approved_digest CHAR(64),
  decision TEXT,
  source_right BOOLEAN,
  operator_authorization BOOLEAN,
  conditions_verified BOOLEAN,
  public_evidence JSONB,
  verified_at TIMESTAMPTZ,
  reviewed_by TEXT,
  expires_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  revoked_by TEXT,
  signature CHAR(64),
  obs_id TEXT,
  obs_spaces_free INTEGER,
  obs_spaces_total INTEGER,
  obs_source TEXT,
  obs_observed_at TIMESTAMPTZ
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT
    s.facility_id,
    s.org_id,
    s.source_id,
    s.source_revision,
    s.revision_number,
    s.approved_capacity,
    s.record_json,
    a.auth_id,
    a.approved_digest,
    a.decision,
    a.source_right,
    a.operator_authorization,
    a.conditions_verified,
    a.public_evidence,
    a.verified_at,
    a.reviewed_by,
    a.expires_at,
    a.revoked_at,
    a.revoked_by,
    a.signature,
    o.obs_id,
    o.spaces_free AS obs_spaces_free,
    o.spaces_total AS obs_spaces_total,
    o.feed_source AS obs_source,
    o.observed_at AS obs_observed_at
  FROM facility_registry r
  JOIN facility_submissions s
    ON s.facility_id = r.facility_id
   AND s.revision_number = r.current_revision_number
  JOIN curator_authorizations a
    ON a.facility_id = s.facility_id
   AND a.org_id = s.org_id
   AND a.source_revision = s.source_revision
   AND a.revision_number = s.revision_number
  LEFT JOIN LATERAL (
    SELECT obs_id, spaces_free, spaces_total, feed_source, observed_at
    FROM occupancy_observations occ
    WHERE occ.facility_id = s.facility_id
      AND occ.org_id = s.org_id
      AND occ.auth_id = a.auth_id
      AND occ.source_revision = a.source_revision
      AND occ.revision_number = a.revision_number
      AND occ.approved_digest = a.approved_digest
      AND occ.authorized = TRUE
      AND (occ.spaces_total IS NOT DISTINCT FROM s.approved_capacity)
    ORDER BY occ.observed_at DESC
    LIMIT 1
  ) o ON TRUE
  WHERE s.status = 'approved'
    AND a.decision = 'approved'
    AND a.revoked_at IS NULL
    AND a.superseded_at IS NULL;
$$;

-- Narrow SECURITY DEFINER hash-chained audit append (operators cannot SELECT/UPDATE/DELETE audit_log)
CREATE OR REPLACE FUNCTION append_audit_event(
  p_event_id UUID,
  p_occurred_at TIMESTAMPTZ,
  p_event_type TEXT,
  p_actor_id TEXT,
  p_actor_role TEXT,
  p_org_id TEXT,
  p_target_type TEXT,
  p_target_id TEXT,
  p_prev_hash CHAR(64),
  p_entry_hash CHAR(64),
  p_detail JSONB
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  INSERT INTO audit_log (
    event_id, occurred_at, event_type, actor_id, actor_role, org_id,
    target_type, target_id, prev_hash, entry_hash, detail
  ) VALUES (
    p_event_id, p_occurred_at, p_event_type, p_actor_id, p_actor_role, p_org_id,
    p_target_type, p_target_id, p_prev_hash, p_entry_hash, p_detail
  );
END;
$$;

CREATE OR REPLACE FUNCTION latest_audit_entry_hash()
RETURNS CHAR(64)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT COALESCE((SELECT entry_hash FROM audit_log ORDER BY seq DESC LIMIT 1), repeat('0', 64)::char(64));
$$;

-- Row-Level Security (RLS) bound strictly to PostgreSQL kernel `current_user` (never raw GUC role strings)
ALTER TABLE facility_registry ENABLE ROW LEVEL SECURITY;
ALTER TABLE facility_registry FORCE ROW LEVEL SECURITY;
ALTER TABLE facility_submissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE facility_submissions FORCE ROW LEVEL SECURITY;
ALTER TABLE facility_evidence ENABLE ROW LEVEL SECURITY;
ALTER TABLE facility_evidence FORCE ROW LEVEL SECURITY;
ALTER TABLE curator_authorizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE curator_authorizations FORCE ROW LEVEL SECURITY;
ALTER TABLE occupancy_observations ENABLE ROW LEVEL SECURITY;
ALTER TABLE occupancy_observations FORCE ROW LEVEL SECURITY;
ALTER TABLE request_nonces ENABLE ROW LEVEL SECURITY;
ALTER TABLE request_nonces FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS registry_select_iso ON facility_registry;
CREATE POLICY registry_select_iso ON facility_registry FOR SELECT
  USING (
    current_user = 'parkenexeus_curator_rw'
    OR (current_user = 'parkenexeus_operator_rw' AND org_id = NULLIF(current_setting('app.current_org_id', true), ''))
  );

DROP POLICY IF EXISTS registry_insert_iso ON facility_registry;
CREATE POLICY registry_insert_iso ON facility_registry FOR INSERT
  WITH CHECK (
    current_user = 'parkenexeus_operator_rw'
    AND org_id = NULLIF(current_setting('app.current_org_id', true), '')
  );

DROP POLICY IF EXISTS registry_update_iso ON facility_registry;
CREATE POLICY registry_update_iso ON facility_registry FOR UPDATE
  USING (
    current_user = 'parkenexeus_operator_rw'
    AND org_id = NULLIF(current_setting('app.current_org_id', true), '')
  )
  WITH CHECK (
    current_user = 'parkenexeus_operator_rw'
    AND org_id = NULLIF(current_setting('app.current_org_id', true), '')
  );

DROP POLICY IF EXISTS submissions_select_iso ON facility_submissions;
CREATE POLICY submissions_select_iso ON facility_submissions FOR SELECT
  USING (
    current_user = 'parkenexeus_curator_rw'
    OR (current_user = 'parkenexeus_operator_rw' AND org_id = NULLIF(current_setting('app.current_org_id', true), ''))
  );

DROP POLICY IF EXISTS submissions_insert_iso ON facility_submissions;
CREATE POLICY submissions_insert_iso ON facility_submissions FOR INSERT
  WITH CHECK (
    current_user = 'parkenexeus_operator_rw'
    AND org_id = NULLIF(current_setting('app.current_org_id', true), '')
  );

DROP POLICY IF EXISTS submissions_update_curator ON facility_submissions;
CREATE POLICY submissions_update_curator ON facility_submissions FOR UPDATE
  USING (
    current_user = 'parkenexeus_curator_rw'
  )
  WITH CHECK (
    current_user = 'parkenexeus_curator_rw'
    AND org_id <> NULLIF(current_setting('app.current_org_id', true), '')
  );

DROP POLICY IF EXISTS evidence_select_iso ON facility_evidence;
CREATE POLICY evidence_select_iso ON facility_evidence FOR SELECT
  USING (
    current_user = 'parkenexeus_curator_rw'
    OR (current_user = 'parkenexeus_operator_rw' AND org_id = NULLIF(current_setting('app.current_org_id', true), ''))
  );

DROP POLICY IF EXISTS evidence_insert_iso ON facility_evidence;
CREATE POLICY evidence_insert_iso ON facility_evidence FOR INSERT
  WITH CHECK (
    current_user = 'parkenexeus_operator_rw'
    AND org_id = NULLIF(current_setting('app.current_org_id', true), '')
  );

DROP POLICY IF EXISTS authorizations_select_iso ON curator_authorizations;
CREATE POLICY authorizations_select_iso ON curator_authorizations FOR SELECT
  USING (
    current_user = 'parkenexeus_curator_rw'
    OR (current_user = 'parkenexeus_operator_rw' AND org_id = NULLIF(current_setting('app.current_org_id', true), ''))
  );

DROP POLICY IF EXISTS authorizations_insert_curator ON curator_authorizations;
CREATE POLICY authorizations_insert_curator ON curator_authorizations FOR INSERT
  WITH CHECK (
    current_user = 'parkenexeus_curator_rw'
    AND org_id <> NULLIF(current_setting('app.current_org_id', true), '')
  );

DROP POLICY IF EXISTS authorizations_update_curator ON curator_authorizations;
CREATE POLICY authorizations_update_curator ON curator_authorizations FOR UPDATE
  USING (
    current_user = 'parkenexeus_curator_rw'
    AND org_id <> NULLIF(current_setting('app.current_org_id', true), '')
  )
  WITH CHECK (
    current_user = 'parkenexeus_curator_rw'
    AND org_id <> NULLIF(current_setting('app.current_org_id', true), '')
  );

DROP POLICY IF EXISTS occupancy_select_iso ON occupancy_observations;
CREATE POLICY occupancy_select_iso ON occupancy_observations FOR SELECT
  USING (
    current_user = 'parkenexeus_curator_rw'
    OR (current_user = 'parkenexeus_operator_rw' AND org_id = NULLIF(current_setting('app.current_org_id', true), ''))
  );

DROP POLICY IF EXISTS occupancy_insert_iso ON occupancy_observations;
CREATE POLICY occupancy_insert_iso ON occupancy_observations FOR INSERT
  WITH CHECK (
    current_user = 'parkenexeus_operator_rw'
    AND org_id = NULLIF(current_setting('app.current_org_id', true), '')
  );

DROP POLICY IF EXISTS nonces_actor_iso ON request_nonces;
CREATE POLICY nonces_actor_iso ON request_nonces FOR ALL
  USING (
    current_user IN ('parkenexeus_operator_rw', 'parkenexeus_curator_rw')
    AND actor_id = NULLIF(current_setting('app.current_user_id', true), '')
  )
  WITH CHECK (
    current_user IN ('parkenexeus_operator_rw', 'parkenexeus_curator_rw')
    AND actor_id = NULLIF(current_setting('app.current_user_id', true), '')
  );

-- Public read-only view excluding private evidence references, reviewer IDs, and draft/superseded records
CREATE OR REPLACE VIEW public_verified_facilities AS
SELECT
  s.facility_id,
  s.org_id,
  s.source_id,
  s.source_revision,
  s.revision_number,
  s.approved_capacity,
  s.record_json,
  a.auth_id,
  a.approved_digest,
  a.source_right,
  a.operator_authorization,
  a.conditions_verified,
  a.public_evidence,
  a.verified_at,
  a.expires_at,
  a.signature
FROM facility_registry r
JOIN facility_submissions s
  ON s.facility_id = r.facility_id
 AND s.revision_number = r.current_revision_number
JOIN curator_authorizations a
  ON a.facility_id = s.facility_id
 AND a.source_revision = s.source_revision
 AND a.revision_number = s.revision_number
WHERE s.status = 'approved'
  AND a.decision = 'approved'
  AND a.revoked_at IS NULL
  AND a.superseded_at IS NULL
  AND (a.expires_at IS NULL OR a.expires_at > NOW());

-- Align least-privilege grants explicitly across every object & helper function
REVOKE ALL ON organizations, users, facility_registry, facility_submissions, facility_evidence, curator_authorizations, occupancy_observations, request_nonces, audit_log FROM PUBLIC;
REVOKE ALL ON FUNCTION resolve_user_by_token_hash(CHAR(64)) FROM PUBLIC;
REVOKE ALL ON FUNCTION get_active_signed_verifications() FROM PUBLIC;
REVOKE ALL ON FUNCTION append_audit_event(UUID, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, CHAR(64), CHAR(64), JSONB) FROM PUBLIC;
REVOKE ALL ON FUNCTION latest_audit_entry_hash() FROM PUBLIC;

-- Runtime roles get no DDL surface: no CREATE on the schema or the database.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
DO $$
BEGIN
  EXECUTE format('REVOKE CREATE ON DATABASE %I FROM PUBLIC', current_database());
END $$;

GRANT USAGE ON SCHEMA public TO parkenexeus_public_ro, parkenexeus_auth_ro, parkenexeus_verifier_ro, parkenexeus_operator_rw, parkenexeus_curator_rw;

-- public_ro reads only the sanitized view; raw occupancy rows carry org/operator identifiers.
GRANT SELECT ON public_verified_facilities TO parkenexeus_public_ro;
GRANT EXECUTE ON FUNCTION resolve_user_by_token_hash(CHAR(64)) TO parkenexeus_auth_ro;
GRANT EXECUTE ON FUNCTION get_active_signed_verifications() TO parkenexeus_verifier_ro;

GRANT SELECT ON organizations, facility_registry, facility_submissions, facility_evidence, curator_authorizations, occupancy_observations TO parkenexeus_operator_rw;
GRANT INSERT, UPDATE ON facility_registry TO parkenexeus_operator_rw;
GRANT INSERT ON facility_submissions, facility_evidence, occupancy_observations TO parkenexeus_operator_rw;
GRANT SELECT, INSERT, DELETE ON request_nonces TO parkenexeus_operator_rw;
GRANT EXECUTE ON FUNCTION append_audit_event(UUID, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, CHAR(64), CHAR(64), JSONB), latest_audit_entry_hash() TO parkenexeus_operator_rw;

GRANT SELECT ON organizations, facility_registry, facility_submissions, facility_evidence, curator_authorizations, occupancy_observations, audit_log TO parkenexeus_curator_rw;
GRANT UPDATE (status, approved_capacity, updated_at) ON facility_submissions TO parkenexeus_curator_rw;
GRANT INSERT, UPDATE ON curator_authorizations TO parkenexeus_curator_rw;
GRANT SELECT, INSERT, DELETE ON request_nonces TO parkenexeus_curator_rw;
GRANT EXECUTE ON FUNCTION append_audit_event(UUID, TIMESTAMPTZ, TEXT, TEXT, TEXT, TEXT, TEXT, TEXT, CHAR(64), CHAR(64), JSONB), latest_audit_entry_hash() TO parkenexeus_curator_rw;

COMMIT;
