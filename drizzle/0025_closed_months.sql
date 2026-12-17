CREATE TABLE "closed_months" (
	"user_id" text NOT NULL,
	"year" integer NOT NULL,
	"month" integer NOT NULL,
	CONSTRAINT "closed_months_user_id_year_month_pk" PRIMARY KEY("user_id","year","month"),
	CONSTRAINT "closed_months_month" CHECK ("closed_months"."month" BETWEEN 1 AND 12)
);
--> statement-breakpoint
ALTER TABLE "closed_months" ADD CONSTRAINT "closed_months_user_id_auth_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_users"("id") ON DELETE cascade ON UPDATE no action;
