CREATE TYPE "public"."booking_status" AS ENUM('draft', 'inquiry', 'held', 'contract_signed', 'confirmed', 'completed', 'expired', 'declined', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."hold_kind" AS ENUM('inquiry', 'client', 'waitlist_offer');--> statement-breakpoint
CREATE TYPE "public"."inquiry_mode" AS ENUM('exclusive', 'multi');--> statement-breakpoint
CREATE TYPE "public"."locale" AS ENUM('ro', 'en');--> statement-breakpoint
CREATE TYPE "public"."role" AS ENUM('admin', 'artist');--> statement-breakpoint
CREATE TYPE "public"."theme" AS ENUM('system', 'light', 'dark');--> statement-breakpoint
CREATE TABLE "artist_genres" (
	"artist_id" uuid NOT NULL,
	"genre_id" uuid NOT NULL,
	CONSTRAINT "artist_genres_artist_id_genre_id_pk" PRIMARY KEY("artist_id","genre_id")
);
--> statement-breakpoint
CREATE TABLE "artist_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"artist_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"url" text NOT NULL,
	"sort" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "artist_media" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"artist_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"storage_key" text,
	"url" text,
	"width" integer,
	"height" integer,
	"alt_text" text,
	"sort" integer DEFAULT 0 NOT NULL,
	"is_public" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "artist_settings" (
	"artist_id" uuid PRIMARY KEY NOT NULL,
	"day_cutoff" time,
	"inquiry_hours" integer,
	"hold_hours" integer,
	"min_gig_minutes" integer,
	"buffer_before_min" integer,
	"buffer_after_min" integer,
	"travel_buffer_min" integer,
	"lead_time_days" integer,
	"max_advance_days" integer,
	"waitlist_enabled" boolean DEFAULT true NOT NULL,
	"inquiry_mode" "inquiry_mode",
	"ics_token_hash" text,
	CONSTRAINT "artist_settings_ics_token_hash_unique" UNIQUE("ics_token_hash")
);
--> statement-breakpoint
CREATE TABLE "artist_translations" (
	"artist_id" uuid NOT NULL,
	"locale" "locale" NOT NULL,
	"bio" text,
	"tagline" text,
	"seo_title" text,
	"seo_description" text,
	CONSTRAINT "artist_translations_artist_id_locale_pk" PRIMARY KEY("artist_id","locale")
);
--> statement-breakpoint
CREATE TABLE "artists" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"display_name" text NOT NULL,
	"is_public" boolean DEFAULT false NOT NULL,
	"created_by" uuid NOT NULL,
	"profile_image_id" uuid,
	"base_city" text,
	"whatsapp_phone" text,
	CONSTRAINT "artists_user_id_unique" UNIQUE("user_id"),
	CONSTRAINT "artists_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"actor_type" text NOT NULL,
	"actor_id" uuid,
	"on_behalf_of" uuid,
	"action" text NOT NULL,
	"entity_type" text NOT NULL,
	"entity_id" uuid NOT NULL,
	"before" jsonb,
	"after" jsonb,
	"request_id" uuid NOT NULL,
	"ip" "inet"
);
--> statement-breakpoint
CREATE TABLE "availability_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"artist_id" uuid NOT NULL,
	"weekday" integer NOT NULL,
	"is_available" boolean NOT NULL,
	"window_start" time,
	"window_end" time,
	"valid_from" date,
	"valid_to" date,
	CONSTRAINT "iso_weekday" CHECK ("availability_rules"."weekday" BETWEEN 1 AND 7)
);
--> statement-breakpoint
CREATE TABLE "booking_action_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"booking_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"created_for" "role" NOT NULL,
	CONSTRAINT "booking_action_tokens_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "booking_share_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"booking_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"scope" text DEFAULT 'read' NOT NULL,
	"expires_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"last_viewed_at" timestamp with time zone,
	CONSTRAINT "booking_share_tokens_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "booking_slots" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"booking_id" uuid NOT NULL,
	"artist_id" uuid NOT NULL,
	"event_date" date NOT NULL,
	"event_range" "tstzrange" NOT NULL,
	"blocked_range" "tstzrange" NOT NULL,
	"status" "booking_status" NOT NULL,
	CONSTRAINT "block_contains_event" CHECK ("booking_slots"."blocked_range" @> "booking_slots"."event_range")
);
--> statement-breakpoint
CREATE TABLE "bookings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reference" text NOT NULL,
	"artist_id" uuid NOT NULL,
	"event_type_id" uuid,
	"client_name" text NOT NULL,
	"client_email" text NOT NULL,
	"client_phone" text NOT NULL,
	"client_locale" "locale" NOT NULL,
	"event_date" date NOT NULL,
	"location_city" text NOT NULL,
	"location_venue" text,
	"status" "booking_status" NOT NULL,
	"source" text NOT NULL,
	"details" jsonb,
	"avans_amount_minor" integer,
	"fee_minor" integer,
	"currency" text,
	"inquiry_sent_at" timestamp with time zone,
	"artist_confirmed_at" timestamp with time zone,
	"artist_declined_reason" text,
	CONSTRAINT "bookings_reference_unique" UNIQUE("reference"),
	CONSTRAINT "booking_slot_parent" UNIQUE("id","artist_id","status")
);
--> statement-breakpoint
CREATE TABLE "contract_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	"locale" "locale" NOT NULL,
	"version" integer NOT NULL,
	"body" text NOT NULL,
	"field_schema" jsonb NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"approved_by" uuid,
	"approved_at" timestamp with time zone,
	"content_hash" text NOT NULL,
	CONSTRAINT "contract_templates_key_locale_version_unique" UNIQUE("key","locale","version")
);
--> statement-breakpoint
CREATE TABLE "contracts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"booking_id" uuid NOT NULL,
	"template_id" uuid NOT NULL,
	"locale" "locale" NOT NULL,
	"field_values" jsonb NOT NULL,
	"sensitive_values" jsonb,
	"consents" jsonb NOT NULL,
	"pdf_key" text,
	"pdf_sha256" text,
	"signed_at" timestamp with time zone,
	"signer_ip" "inet",
	"signer_user_agent" text,
	"emailed_at" timestamp with time zone,
	"retention_until" timestamp with time zone,
	"purged_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "date_override_intervals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"date_override_id" uuid NOT NULL,
	"start_at" timestamp with time zone NOT NULL,
	"end_at" timestamp with time zone NOT NULL,
	"location_city" text,
	CONSTRAINT "positive_override_duration" CHECK ("date_override_intervals"."end_at" > "date_override_intervals"."start_at")
);
--> statement-breakpoint
CREATE TABLE "date_overrides" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"artist_id" uuid NOT NULL,
	"event_date" date NOT NULL,
	"kind" text NOT NULL,
	"day_cutoff" time,
	"buffer_before_min" integer,
	"buffer_after_min" integer,
	"note" text,
	CONSTRAINT "date_overrides_artist_id_event_date_unique" UNIQUE("artist_id","event_date")
);
--> statement-breakpoint
CREATE TABLE "event_type_translations" (
	"event_type_id" uuid NOT NULL,
	"locale" "locale" NOT NULL,
	"label" text NOT NULL,
	CONSTRAINT "event_type_translations_event_type_id_locale_pk" PRIMARY KEY("event_type_id","locale")
);
--> statement-breakpoint
CREATE TABLE "event_types" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	CONSTRAINT "event_types_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "genre_translations" (
	"genre_id" uuid NOT NULL,
	"locale" "locale" NOT NULL,
	"label" text NOT NULL,
	CONSTRAINT "genre_translations_genre_id_locale_pk" PRIMARY KEY("genre_id","locale")
);
--> statement-breakpoint
CREATE TABLE "genres" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"key" text NOT NULL,
	CONSTRAINT "genres_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "global_settings" (
	"singleton" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"day_cutoff" time DEFAULT '04:00' NOT NULL,
	"timezone" text DEFAULT 'Europe/Bucharest' NOT NULL,
	"inquiry_hours" integer DEFAULT 24 NOT NULL,
	"hold_hours" integer DEFAULT 72 NOT NULL,
	"waitlist_claim_hours" integer DEFAULT 24 NOT NULL,
	"min_gig_minutes" integer DEFAULT 60 NOT NULL,
	"buffer_before_min" integer DEFAULT 0 NOT NULL,
	"buffer_after_min" integer DEFAULT 0 NOT NULL,
	"slot_step_minutes" integer DEFAULT 30 NOT NULL,
	"inquiry_mode" "inquiry_mode" DEFAULT 'exclusive' NOT NULL,
	"default_locale" "locale" DEFAULT 'ro' NOT NULL,
	CONSTRAINT "single_global_settings" CHECK ("global_settings"."singleton")
);
--> statement-breakpoint
CREATE TABLE "holds" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"booking_id" uuid NOT NULL,
	"kind" "hold_kind" NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"released_at" timestamp with time zone,
	"release_reason" text
);
--> statement-breakpoint
CREATE TABLE "notification_outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" text NOT NULL,
	"to" text NOT NULL,
	"locale" "locale" NOT NULL,
	"payload" jsonb NOT NULL,
	"dedupe_key" text NOT NULL,
	"status" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "notification_outbox_dedupe_key_unique" UNIQUE("dedupe_key")
);
--> statement-breakpoint
CREATE TABLE "payments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"booking_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"amount_minor" integer,
	"currency" text,
	"provider" text DEFAULT 'manual' NOT NULL,
	"provider_ref" text,
	"status" text NOT NULL,
	"paid_at" timestamp with time zone,
	"marked_by" uuid
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"email" text NOT NULL,
	"name" text NOT NULL,
	"role" "role" NOT NULL,
	"locale" "locale" DEFAULT 'ro' NOT NULL,
	"theme_preference" "theme" DEFAULT 'system' NOT NULL,
	"status" text NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "waitlist_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"artist_id" uuid NOT NULL,
	"event_date" date NOT NULL,
	"requested_range" "tstzrange" NOT NULL,
	"client_name" text NOT NULL,
	"client_email" text NOT NULL,
	"client_phone" text NOT NULL,
	"locale" "locale" NOT NULL,
	"status" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"offered_at" timestamp with time zone,
	"claim_expires_at" timestamp with time zone,
	"claim_token_hash" text,
	"email_verified_at" timestamp with time zone,
	CONSTRAINT "waitlist_entries_claim_token_hash_unique" UNIQUE("claim_token_hash")
);
--> statement-breakpoint
ALTER TABLE "artist_genres" ADD CONSTRAINT "artist_genres_artist_id_artists_id_fk" FOREIGN KEY ("artist_id") REFERENCES "public"."artists"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artist_genres" ADD CONSTRAINT "artist_genres_genre_id_genres_id_fk" FOREIGN KEY ("genre_id") REFERENCES "public"."genres"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artist_links" ADD CONSTRAINT "artist_links_artist_id_artists_id_fk" FOREIGN KEY ("artist_id") REFERENCES "public"."artists"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artist_media" ADD CONSTRAINT "artist_media_artist_id_artists_id_fk" FOREIGN KEY ("artist_id") REFERENCES "public"."artists"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artist_settings" ADD CONSTRAINT "artist_settings_artist_id_artists_id_fk" FOREIGN KEY ("artist_id") REFERENCES "public"."artists"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artist_translations" ADD CONSTRAINT "artist_translations_artist_id_artists_id_fk" FOREIGN KEY ("artist_id") REFERENCES "public"."artists"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artists" ADD CONSTRAINT "artists_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artists" ADD CONSTRAINT "artists_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artists" ADD CONSTRAINT "artists_profile_image_id_artist_media_id_fk" FOREIGN KEY ("profile_image_id") REFERENCES "public"."artist_media"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "availability_rules" ADD CONSTRAINT "availability_rules_artist_id_artists_id_fk" FOREIGN KEY ("artist_id") REFERENCES "public"."artists"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_action_tokens" ADD CONSTRAINT "booking_action_tokens_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_share_tokens" ADD CONSTRAINT "booking_share_tokens_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "booking_slots" ADD CONSTRAINT "slot_matches_booking" FOREIGN KEY ("booking_id","artist_id","status") REFERENCES "public"."bookings"("id","artist_id","status") ON DELETE no action ON UPDATE cascade;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_artist_id_artists_id_fk" FOREIGN KEY ("artist_id") REFERENCES "public"."artists"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_event_type_id_event_types_id_fk" FOREIGN KEY ("event_type_id") REFERENCES "public"."event_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contract_templates" ADD CONSTRAINT "contract_templates_approved_by_users_id_fk" FOREIGN KEY ("approved_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contracts" ADD CONSTRAINT "contracts_template_id_contract_templates_id_fk" FOREIGN KEY ("template_id") REFERENCES "public"."contract_templates"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "date_override_intervals" ADD CONSTRAINT "date_override_intervals_date_override_id_date_overrides_id_fk" FOREIGN KEY ("date_override_id") REFERENCES "public"."date_overrides"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "date_overrides" ADD CONSTRAINT "date_overrides_artist_id_artists_id_fk" FOREIGN KEY ("artist_id") REFERENCES "public"."artists"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_type_translations" ADD CONSTRAINT "event_type_translations_event_type_id_event_types_id_fk" FOREIGN KEY ("event_type_id") REFERENCES "public"."event_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "genre_translations" ADD CONSTRAINT "genre_translations_genre_id_genres_id_fk" FOREIGN KEY ("genre_id") REFERENCES "public"."genres"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "holds" ADD CONSTRAINT "holds_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_booking_id_bookings_id_fk" FOREIGN KEY ("booking_id") REFERENCES "public"."bookings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_marked_by_users_id_fk" FOREIGN KEY ("marked_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "waitlist_entries" ADD CONSTRAINT "waitlist_entries_artist_id_artists_id_fk" FOREIGN KEY ("artist_id") REFERENCES "public"."artists"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "slots_by_booking" ON "booking_slots" USING btree ("booking_id");--> statement-breakpoint
CREATE UNIQUE INDEX "one_active_hold" ON "holds" USING btree ("booking_id") WHERE "holds"."released_at" IS NULL;