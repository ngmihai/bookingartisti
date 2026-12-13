ALTER TABLE "date_overrides" ADD COLUMN "travel_buffer_min" integer;--> statement-breakpoint
ALTER TABLE "global_settings" ADD COLUMN "travel_buffer_min" integer DEFAULT 0 NOT NULL;
