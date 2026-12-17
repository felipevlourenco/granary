CREATE TABLE "documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"storage_key" text NOT NULL,
	"client_ref" text,
	"filename" text NOT NULL,
	"mime" text DEFAULT 'application/pdf' NOT NULL,
	"byte_size" integer NOT NULL,
	"sha256" text NOT NULL,
	"state" text DEFAULT 'pending' NOT NULL,
	"reject_reason" text,
	"expires_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "documents_storage_key_unique" UNIQUE("storage_key"),
	CONSTRAINT "documents_user_id_id" UNIQUE("user_id","id"),
	CONSTRAINT "documents_state" CHECK ("documents"."state" IN ('pending', 'validating', 'scanning', 'ready', 'rejected', 'deleting')),
	CONSTRAINT "documents_mime" CHECK ("documents"."mime" = 'application/pdf'),
	CONSTRAINT "documents_size" CHECK ("documents"."byte_size" > 0),
	CONSTRAINT "documents_sha256" CHECK ("documents"."sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_user_id_auth_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "documents_user_client_ref" ON "documents" USING btree ("user_id","client_ref") WHERE "documents"."client_ref" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "documents_user_state" ON "documents" USING btree ("user_id","state");--> statement-breakpoint
CREATE INDEX "documents_state_expires" ON "documents" USING btree ("state","expires_at");