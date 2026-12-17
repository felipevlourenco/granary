ALTER TABLE "payment_methods" DROP CONSTRAINT "moves_an_account";--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "from_account_id" integer;--> statement-breakpoint
ALTER TABLE "transactions" ADD COLUMN "to_account_id" integer;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_from_account_id_accounts_id_fk" FOREIGN KEY ("from_account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_to_account_id_accounts_id_fk" FOREIGN KEY ("to_account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_methods" ADD CONSTRAINT "moves_an_account" CHECK ("payment_methods"."from_account_id" IS NOT NULL OR "payment_methods"."to_account_id" IS NOT NULL OR "payment_methods"."code" = 'TR');--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_transfer" CHECK (("transactions"."from_account_id" IS NULL) = ("transactions"."to_account_id" IS NULL) AND ("transactions"."payment_method_code" = 'TR') = ("transactions"."from_account_id" IS NOT NULL) AND ("transactions"."from_account_id" IS NULL OR "transactions"."from_account_id" <> "transactions"."to_account_id"));--> statement-breakpoint
-- Hand-written (T65): the method of a Transferência launch. It has no legs: each launch names its accounts.
INSERT INTO "payment_methods" ("code", "name", "kind") VALUES ('TR', 'Transferência', 'transfer') ON CONFLICT ("code") DO NOTHING;--> statement-breakpoint
-- Hand-written (T65): what each transaction moves, between which accounts. Balances read it.
CREATE VIEW "account_moves" AS
SELECT t."id" AS transaction_id, t."date", t."amount_cents",
       COALESCE(t."from_account_id", m."from_account_id") AS from_account_id,
       COALESCE(t."to_account_id", m."to_account_id") AS to_account_id
FROM "transactions" t
JOIN "payment_methods" m ON m."code" = t."payment_method_code";
