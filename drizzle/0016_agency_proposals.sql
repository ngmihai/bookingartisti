CREATE TABLE "mcp_idempotency" (
	"connection_id" uuid NOT NULL,
	"key_hash" text NOT NULL,
	"request_hash" text NOT NULL,
	"proposal_id" uuid NOT NULL,
	"receipt" jsonb,
	CONSTRAINT "mcp_idempotency_connection_id_key_hash_pk" PRIMARY KEY("connection_id","key_hash"),
	CONSTRAINT "mcp_idempotency_proposal_id_unique" UNIQUE("proposal_id")
);
--> statement-breakpoint
CREATE TABLE "mcp_proposals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"connection_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"tool" text NOT NULL,
	"reason" text NOT NULL,
	"payload" jsonb NOT NULL,
	"digest" text NOT NULL,
	"expected" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"decided_at" timestamp with time zone,
	CONSTRAINT "proposal_status" CHECK ("mcp_proposals"."status" in ('pending','approved','rejected'))
);
--> statement-breakpoint
ALTER TABLE "mcp_idempotency" ADD CONSTRAINT "mcp_idempotency_connection_id_mcp_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."mcp_connections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_idempotency" ADD CONSTRAINT "mcp_idempotency_proposal_id_mcp_proposals_id_fk" FOREIGN KEY ("proposal_id") REFERENCES "public"."mcp_proposals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_proposals" ADD CONSTRAINT "mcp_proposals_connection_id_mcp_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."mcp_connections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_proposals" ADD CONSTRAINT "mcp_proposals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "agency_pending" ON "mcp_proposals" USING btree ("user_id","status","expires_at");
--> statement-breakpoint
-- Apply attribution to every nested domain audit row, including cascade jobs.
CREATE FUNCTION ba_delegate_audit() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE proposal uuid := nullif(current_setting('ba.proposal',true),'')::uuid;
BEGIN
 IF proposal IS NOT NULL THEN
  SELECT 'ai',p.connection_id,p.user_id,p.id,p.reason
  INTO STRICT NEW.actor_type,NEW.actor_id,NEW.on_behalf_of,NEW.proposal_id,NEW.reason
  FROM mcp_proposals p WHERE p.id=proposal;
 END IF;
 RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER delegate_audit BEFORE INSERT ON audit_log FOR EACH ROW EXECUTE FUNCTION ba_delegate_audit();
