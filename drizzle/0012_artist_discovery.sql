CREATE TABLE "artist_event_types" (
	"artist_id" uuid NOT NULL,
	"event_type_id" uuid NOT NULL,
	CONSTRAINT "artist_event_types_artist_id_event_type_id_pk" PRIMARY KEY("artist_id","event_type_id")
);
--> statement-breakpoint
ALTER TABLE "artist_settings" ADD COLUMN "schedule_revision" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "artists" ADD COLUMN "artist_type" text;--> statement-breakpoint
ALTER TABLE "artists" ADD COLUMN "featured_rank" integer;--> statement-breakpoint
ALTER TABLE "artist_event_types" ADD CONSTRAINT "artist_event_types_artist_id_artists_id_fk" FOREIGN KEY ("artist_id") REFERENCES "public"."artists"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "artist_event_types" ADD CONSTRAINT "artist_event_types_event_type_id_event_types_id_fk" FOREIGN KEY ("event_type_id") REFERENCES "public"."event_types"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "event_artists" ON "artist_event_types" USING btree ("event_type_id","artist_id");--> statement-breakpoint
CREATE INDEX "artist_link_order" ON "artist_links" USING btree ("artist_id","sort");--> statement-breakpoint
CREATE INDEX "media_list" ON "artist_media" USING btree ("artist_id","kind","is_public","sort");--> statement-breakpoint
CREATE INDEX "featured_order" ON "artists" USING btree ("featured_rank","id") WHERE "artists"."is_public" AND "artists"."featured_rank" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "weekly_artist" ON "availability_rules" USING btree ("artist_id","weekday");--> statement-breakpoint
CREATE INDEX "artist_event_status" ON "bookings" USING btree ("artist_id","event_date","status");--> statement-breakpoint
CREATE INDEX "override_hours" ON "date_override_intervals" USING btree ("date_override_id","start_at");--> statement-breakpoint
ALTER TABLE "artists" ADD CONSTRAINT "artist_type_allowed" CHECK ("artists"."artist_type" in ('dj','live_band','cover_band','solo_vocalist','instrumentalist','ensemble'));--> statement-breakpoint
ALTER TABLE "artists" ADD CONSTRAINT "positive_featured_rank" CHECK ("artists"."featured_rank">0);
--> statement-breakpoint
UPDATE artist_media m SET is_public=true FROM artists a
 WHERE m.artist_id=a.id AND m.id=a.profile_image_id AND m.kind='profile';
