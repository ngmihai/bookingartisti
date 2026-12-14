ALTER TABLE "bookings" ADD COLUMN "canonical_email" text;--> statement-breakpoint
ALTER TABLE "bookings" ADD COLUMN "normalized_phone" text;--> statement-breakpoint
ALTER TABLE "waitlist_entries" ADD COLUMN "canonical_email" text;--> statement-breakpoint
ALTER TABLE "waitlist_entries" ADD COLUMN "normalized_phone" text;--> statement-breakpoint
UPDATE "bookings"
SET
  "canonical_email" = regexp_replace(lower(trim("client_email")), '\+[^@]*@', '@'),
  "normalized_phone" = CASE
    WHEN trim("client_phone") ~ '^\+' AND length(regexp_replace("client_phone", '[^0-9]', '', 'g')) BETWEEN 7 AND 15
      THEN '+' || regexp_replace("client_phone", '[^0-9]', '', 'g')
    WHEN regexp_replace("client_phone", '[^0-9]', '', 'g') ~ '^00[0-9]{7,15}$'
      THEN '+' || substr(regexp_replace("client_phone", '[^0-9]', '', 'g'), 3)
    WHEN regexp_replace("client_phone", '[^0-9]', '', 'g') ~ '^0[0-9]{9}$'
      THEN '+40' || substr(regexp_replace("client_phone", '[^0-9]', '', 'g'), 2)
    WHEN length(regexp_replace("client_phone", '[^0-9]', '', 'g')) BETWEEN 7 AND 15
      THEN '+' || regexp_replace("client_phone", '[^0-9]', '', 'g')
    ELSE "client_phone"
  END;--> statement-breakpoint
UPDATE "waitlist_entries"
SET
  "canonical_email" = regexp_replace(lower(trim("client_email")), '\+[^@]*@', '@'),
  "normalized_phone" = CASE
    WHEN trim("client_phone") ~ '^\+' AND length(regexp_replace("client_phone", '[^0-9]', '', 'g')) BETWEEN 7 AND 15
      THEN '+' || regexp_replace("client_phone", '[^0-9]', '', 'g')
    WHEN regexp_replace("client_phone", '[^0-9]', '', 'g') ~ '^00[0-9]{7,15}$'
      THEN '+' || substr(regexp_replace("client_phone", '[^0-9]', '', 'g'), 3)
    WHEN regexp_replace("client_phone", '[^0-9]', '', 'g') ~ '^0[0-9]{9}$'
      THEN '+40' || substr(regexp_replace("client_phone", '[^0-9]', '', 'g'), 2)
    WHEN length(regexp_replace("client_phone", '[^0-9]', '', 'g')) BETWEEN 7 AND 15
      THEN '+' || regexp_replace("client_phone", '[^0-9]', '', 'g')
    ELSE "client_phone"
  END;--> statement-breakpoint
CREATE INDEX "bookings_active_canonical_email_idx"
  ON "bookings" ("artist_id", "canonical_email")
  WHERE "status" IN ('inquiry', 'held', 'contract_signed', 'confirmed');--> statement-breakpoint
CREATE INDEX "bookings_active_normalized_phone_idx"
  ON "bookings" ("artist_id", "normalized_phone")
  WHERE "status" IN ('inquiry', 'held', 'contract_signed', 'confirmed');--> statement-breakpoint
CREATE INDEX "waitlist_active_canonical_email_idx"
  ON "waitlist_entries" ("artist_id", "event_date", "canonical_email")
  WHERE "status" IN ('waiting', 'offered');--> statement-breakpoint
CREATE INDEX "waitlist_active_normalized_phone_idx"
  ON "waitlist_entries" ("artist_id", "event_date", "normalized_phone")
  WHERE "status" IN ('waiting', 'offered');--> statement-breakpoint
CREATE INDEX "waitlist_unverified_expiry_idx"
  ON "waitlist_entries" ("artist_id", "event_date", "verify_expires_at")
  WHERE "status" = 'waiting' AND "email_verified_at" IS NULL;
