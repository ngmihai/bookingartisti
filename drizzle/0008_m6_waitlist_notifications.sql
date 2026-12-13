CREATE TABLE "client_portal_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "client_portal_tokens_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "artist_settings" ADD COLUMN "notify_email" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "artist_settings" ADD COLUMN "notify_whatsapp" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "booking_slots" ADD COLUMN "is_waitlist_offer" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "waitlist_entries" ADD COLUMN "verify_token_hash" text;--> statement-breakpoint
ALTER TABLE "waitlist_entries" ADD COLUMN "verify_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "waitlist_entries" ADD COLUMN "withdraw_token_hash" text;--> statement-breakpoint
ALTER TABLE "waitlist_entries" ADD COLUMN "offer_booking_id" uuid;--> statement-breakpoint
CREATE INDEX "client_portal_tokens_email_created" ON "client_portal_tokens" USING btree ("email","created_at");--> statement-breakpoint
ALTER TABLE "waitlist_entries" ADD CONSTRAINT "waitlist_entries_offer_booking_id_bookings_id_fk" FOREIGN KEY ("offer_booking_id") REFERENCES "public"."bookings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waitlist_entries" ADD CONSTRAINT "waitlist_entries_verify_token_hash_unique" UNIQUE("verify_token_hash");--> statement-breakpoint
ALTER TABLE "waitlist_entries" ADD CONSTRAINT "waitlist_entries_withdraw_token_hash_unique" UNIQUE("withdraw_token_hash");--> statement-breakpoint
ALTER TABLE "booking_slots" DROP CONSTRAINT "booking_slots_no_overlap";--> statement-breakpoint
ALTER TABLE "booking_slots"
  ADD CONSTRAINT "booking_slots_no_overlap"
  EXCLUDE USING gist ("artist_id" WITH =, "blocked_range" WITH &&)
  WHERE (
    "status" IN ('inquiry', 'held', 'contract_signed', 'confirmed')
    OR ("status" = 'draft' AND "is_waitlist_offer" = true)
  );--> statement-breakpoint
CREATE UNIQUE INDEX "waitlist_one_active_per_day"
  ON "waitlist_entries" ("artist_id", "event_date", lower("client_email"))
  WHERE "status" IN ('waiting', 'offered');--> statement-breakpoint
CREATE INDEX "waitlist_fifo_idx"
  ON "waitlist_entries" ("artist_id", "status", "created_at")
  WHERE "status" IN ('waiting', 'offered');--> statement-breakpoint
CREATE INDEX "waitlist_offer_booking_idx"
  ON "waitlist_entries" ("offer_booking_id")
  WHERE "offer_booking_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "contracts_retention_due_idx"
  ON "contracts" ("retention_until")
  WHERE "purged_at" IS NULL AND "sensitive_values" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "notification_outbox_retry_idx"
  ON "notification_outbox" ("status", "attempts")
  WHERE "status" IN ('pending', 'failed');
