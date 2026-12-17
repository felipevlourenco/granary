ALTER TABLE "transactions" ADD COLUMN "to_amount_cents" integer;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_to_amount" CHECK ("transactions"."to_amount_cents" IS NULL OR "transactions"."to_amount_cents" > 0);--> statement-breakpoint
-- Hand-written (T129): the amount that arrives, when a transfer's two accounts have different currencies. The view gives balances
-- the leg's own amount: `amount_cents` leaves the from account, `to_amount_cents` (else the same number) reaches the to account.
CREATE OR REPLACE VIEW "account_moves" AS
SELECT t."id" AS transaction_id, t."date", t."amount_cents",
       COALESCE(t."from_account_id", m."from_account_id") AS from_account_id,
       COALESCE(t."to_account_id", m."to_account_id") AS to_account_id,
       t."user_id",
       COALESCE(t."to_amount_cents", t."amount_cents") AS to_amount_cents
FROM "transactions" t
JOIN "payment_methods" m ON m."user_id" = t."user_id" AND m."code" = t."payment_method_code";
