CREATE TABLE "calendar_slot_cancellations" (
	"slot_id" uuid PRIMARY KEY NOT NULL,
	"booking_id" uuid NOT NULL,
	"artist_id" uuid NOT NULL,
	"event_range" "tstzrange" NOT NULL,
	"cancelled_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sequence" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "proposal_id" uuid;--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "reason" text;--> statement-breakpoint
ALTER TABLE "waitlist_entries" ADD COLUMN "location_city" text;--> statement-breakpoint
CREATE INDEX "calendar_cancellations_artist" ON "calendar_slot_cancellations" USING btree ("artist_id","cancelled_at");--> statement-breakpoint
CREATE INDEX "audit_entity" ON "audit_log" USING btree ("entity_type","entity_id","at");--> statement-breakpoint
CREATE INDEX "audit_delegation" ON "audit_log" USING btree ("on_behalf_of","at");--> statement-breakpoint
-- Never collapse two people's entries silently. Run the preflight before applying.
CREATE FUNCTION pg_temp.ba_contact(value text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
 WITH normalized AS (SELECT regexp_replace(lower(trim(value)), '\+[^@]*@', '@') AS email)
 SELECT CASE WHEN split_part(email,'@',2) IN ('gmail.com','googlemail.com')
 THEN replace(split_part(email,'@',1),'.','') || '@gmail.com' ELSE email END FROM normalized
$$;
--> statement-breakpoint
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM waitlist_entries WHERE status IN ('waiting','offered')
 GROUP BY artist_id,event_date,pg_temp.ba_contact(client_email) HAVING count(*) > 1)
 OR EXISTS (SELECT 1 FROM waitlist_entries WHERE status IN ('waiting','offered') AND normalized_phone IS NOT NULL
 GROUP BY artist_id,event_date,normalized_phone HAVING count(*) > 1)
 THEN RAISE EXCEPTION 'Review conflicting active waitlist identities before upgrading'; END IF;
END $$;
--> statement-breakpoint
UPDATE bookings SET canonical_email=pg_temp.ba_contact(client_email);
--> statement-breakpoint
UPDATE waitlist_entries SET canonical_email=pg_temp.ba_contact(client_email);
--> statement-breakpoint
CREATE UNIQUE INDEX "waitlist_unique_contact_email" ON "waitlist_entries" USING btree ("artist_id","event_date","canonical_email") WHERE "waitlist_entries"."status" in ('waiting','offered') AND "waitlist_entries"."canonical_email" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "waitlist_unique_contact_phone" ON "waitlist_entries" USING btree ("artist_id","event_date","normalized_phone") WHERE "waitlist_entries"."status" in ('waiting','offered') AND "waitlist_entries"."normalized_phone" IS NOT NULL;