ALTER TABLE "accounts" ADD COLUMN "currency" text DEFAULT 'EUR' NOT NULL;--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_currency" CHECK ("accounts"."currency" IN ('EUR', 'BRL'));--> statement-breakpoint
-- Hand-written (T97): Real counts only transactions in EUR, the currency of the budget. A transaction's currency is
-- the one of its account: its own (a Transferência), else its method's. T98 replaces this with the "counts in the budget" rule.
CREATE OR REPLACE VIEW "real_entries" AS
SELECT t."id" AS transaction_id, t."date", t."category_id", t."amount_cents", t."user_id"
FROM "transactions" t
JOIN "payment_methods" m ON m."user_id" = t."user_id" AND m."code" = t."payment_method_code"
JOIN "accounts" a ON a."id" = COALESCE(t."from_account_id", m."from_account_id", m."to_account_id")
WHERE a."currency" = 'EUR' AND NOT EXISTS (SELECT 1 FROM "bill_items" i WHERE i."transaction_id" = t."id")
UNION ALL
SELECT t."id" AS transaction_id, to_char((t."date")::date + make_interval(months => (i."installment" - 1)), 'YYYY-MM-DD') AS date, t."category_id", i."amount_cents", t."user_id"
FROM "bill_items" i
JOIN "transactions" t ON t."id" = i."transaction_id"
JOIN "payment_methods" m ON m."user_id" = t."user_id" AND m."code" = t."payment_method_code"
JOIN "accounts" a ON a."id" = COALESCE(t."from_account_id", m."from_account_id", m."to_account_id")
WHERE a."currency" = 'EUR';
