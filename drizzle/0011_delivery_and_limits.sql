CREATE TABLE "rate_limit_buckets" (
	"identifier" text NOT NULL,
	"operation" text NOT NULL,
	"window_start" timestamp with time zone NOT NULL,
	"count" integer NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "rate_limit_buckets_identifier_operation_window_start_pk" PRIMARY KEY("identifier","operation","window_start")
);
--> statement-breakpoint
ALTER TABLE "contracts" ADD COLUMN "pdf_retention_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "contracts" ADD COLUMN "pdf_purged_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "notification_outbox" ADD COLUMN "created_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "notification_outbox" ADD COLUMN "available_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "notification_outbox" ADD COLUMN "claimed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "notification_outbox" ADD COLUMN "lease_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "notification_outbox" ADD COLUMN "claim_id" uuid;--> statement-breakpoint
ALTER TABLE "notification_outbox" ADD COLUMN "sent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "notification_outbox" ADD COLUMN "failure_category" text;--> statement-breakpoint
CREATE INDEX "limit_cleanup" ON "rate_limit_buckets" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "outbox_due" ON "notification_outbox" USING btree ("available_at","id") WHERE "notification_outbox"."status" in ('pending','failed','sending');