-- PARKENEXEUS Migration 003
-- Curators may replace the redaction region set for a photo while a report is pending
-- (the redacted derivative is regenerated from the latest set). No DDL is granted.
-- Deleting rows is additionally gated by the pending-only RLS policy in 002.

BEGIN;

GRANT DELETE ON incident_redactions TO parkenexeus_curator_rw;

COMMIT;
