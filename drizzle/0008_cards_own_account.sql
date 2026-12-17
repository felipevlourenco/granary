-- Hand-written (T61): purchases on a card's method (any card, not only CC) may be refunds or in parcelas.
CREATE FUNCTION "is_card_method"(code text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS (SELECT 1 FROM "payment_methods" WHERE "code" = $1 AND "kind" = 'card') $$;--> statement-breakpoint
ALTER TABLE "transactions" DROP CONSTRAINT "transactions_amount_sign";--> statement-breakpoint
ALTER TABLE "transactions" DROP CONSTRAINT "transactions_installments";--> statement-breakpoint
ALTER TABLE "cards" ADD COLUMN "account_id" integer;--> statement-breakpoint
ALTER TABLE "cards" ADD COLUMN "pays_with" text;--> statement-breakpoint
-- Hand-written (T61): the one card gets the shared card account and DB, which paid its bills until now.
UPDATE "cards" SET "account_id" = (SELECT "id" FROM "accounts" WHERE "type" = 'card' ORDER BY "id" LIMIT 1), "pays_with" = 'DB';--> statement-breakpoint
ALTER TABLE "cards" ALTER COLUMN "account_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "cards" ALTER COLUMN "pays_with" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "cards" ADD CONSTRAINT "cards_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cards" ADD CONSTRAINT "cards_pays_with_payment_methods_code_fk" FOREIGN KEY ("pays_with") REFERENCES "public"."payment_methods"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cards" ADD CONSTRAINT "cards_account_id_unique" UNIQUE("account_id");--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_amount_sign" CHECK ("transactions"."amount_cents" > 0 OR ("transactions"."amount_cents" < 0 AND is_card_method("transactions"."payment_method_code") AND "transactions"."installments" = 1));--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_installments" CHECK ("transactions"."installments" BETWEEN 1 AND 48 AND ("transactions"."installments" = 1 OR is_card_method("transactions"."payment_method_code")));