CREATE TABLE "exchange_rates" (
	"user_id" text NOT NULL,
	"currency" text NOT NULL,
	"rate" numeric(12, 4) NOT NULL,
	CONSTRAINT "exchange_rates_user_id_currency_pk" PRIMARY KEY("user_id","currency"),
	CONSTRAINT "exchange_rates_currency" CHECK ("exchange_rates"."currency" IN ('BRL', 'USD')),
	CONSTRAINT "exchange_rates_rate" CHECK ("exchange_rates"."rate" > 0)
);
--> statement-breakpoint
ALTER TABLE "exchange_rates" ADD CONSTRAINT "exchange_rates_user_id_auth_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_users"("id") ON DELETE no action ON UPDATE no action;
