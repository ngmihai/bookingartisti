CREATE EXTENSION IF NOT EXISTS btree_gist;
--> statement-breakpoint
-- The exclusive inquiry policy is the M1 default. A multi-inquiry policy
-- requires a new migration, not just a different settings value.
ALTER TABLE booking_slots
  ADD CONSTRAINT valid_event_range CHECK (
    lower_inc(event_range) AND NOT upper_inc(event_range)
    AND NOT upper_inf(event_range)
  ),
  ADD CONSTRAINT valid_blocked_range CHECK (
    lower_inc(blocked_range) AND NOT upper_inc(blocked_range)
    AND NOT upper_inf(blocked_range)
  ),
  ADD CONSTRAINT booking_slots_no_overlap
    EXCLUDE USING gist (artist_id WITH =, blocked_range WITH &&)
    WHERE (status IN ('inquiry', 'held', 'contract_signed', 'confirmed'));
--> statement-breakpoint
ALTER TABLE waitlist_entries ADD CONSTRAINT valid_requested_range CHECK (
  lower_inc(requested_range) AND NOT upper_inc(requested_range)
  AND NOT upper_inf(requested_range)
);
--> statement-breakpoint
INSERT INTO global_settings DEFAULT VALUES;
--> statement-breakpoint
CREATE FUNCTION prevent_audit_changes() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_log is append-only' USING ERRCODE = '42501';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER audit_log_append_only
  BEFORE UPDATE OR DELETE OR TRUNCATE ON audit_log
  FOR EACH STATEMENT EXECUTE FUNCTION prevent_audit_changes();