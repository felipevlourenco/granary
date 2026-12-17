CREATE TABLE "invoice_reminder_reads" (
	"user_id" text NOT NULL,
	"invoice_id" integer NOT NULL,
	"occurrence_date" text NOT NULL,
	"read_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invoice_reminder_reads_user_id_invoice_id_occurrence_date_pk" PRIMARY KEY("user_id","invoice_id","occurrence_date"),
	CONSTRAINT "invoice_reminder_reads_date" CHECK ("invoice_reminder_reads"."occurrence_date" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$')
);
--> statement-breakpoint
ALTER TABLE "auth_users" ADD COLUMN "time_zone" text;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "reminder_offsets" integer[] DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE "invoice_reminder_reads" ADD CONSTRAINT "invoice_reminder_reads_user_id_auth_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoice_reminder_reads" ADD CONSTRAINT "invoice_reminder_reads_user_id_invoice_id_invoices_user_id_id_fk" FOREIGN KEY ("user_id","invoice_id") REFERENCES "public"."invoices"("user_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_reminder_offsets" CHECK ("invoices"."reminder_offsets" <@ ARRAY[7, 3, 1, 0, -1]);