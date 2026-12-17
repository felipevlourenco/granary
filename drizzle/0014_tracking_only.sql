ALTER TABLE "accounts" ADD COLUMN "tracking_only" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Hand-written (T98): every transaction with the account it belongs to, parcelas by month.
CREATE VIEW "ledger_entries" AS
SELECT t."id" AS transaction_id, t."date", t."category_id", t."amount_cents", t."user_id",
       COALESCE(t."from_account_id", m."from_account_id", m."to_account_id") AS account_id,
       COALESCE(t."to_account_id", m."to_account_id") AS to_account_id,
       1 AS installment
FROM "transactions" t
JOIN "payment_methods" m ON m."user_id" = t."user_id" AND m."code" = t."payment_method_code"
WHERE NOT EXISTS (SELECT 1 FROM "bill_items" i WHERE i."transaction_id" = t."id")
UNION ALL
SELECT t."id" AS transaction_id, to_char((t."date")::date + make_interval(months => (i."installment" - 1)), 'YYYY-MM-DD') AS date, t."category_id", i."amount_cents", t."user_id",
       COALESCE(t."from_account_id", m."from_account_id", m."to_account_id") AS account_id,
       COALESCE(t."to_account_id", m."to_account_id") AS to_account_id,
       i."installment"
FROM "bill_items" i
JOIN "transactions" t ON t."id" = i."transaction_id"
JOIN "payment_methods" m ON m."user_id" = t."user_id" AND m."code" = t."payment_method_code";
--> statement-breakpoint
-- The one rule (T98): an account is tracked when it, or the account that pays its card, says so; only a EUR account that is not is in the budget.
CREATE VIEW "account_scope" AS
SELECT a."id" AS account_id, a."user_id",
       (a."tracking_only" OR COALESCE(p."tracking_only", false)) AS tracked,
       (a."currency" = 'EUR' AND NOT (a."tracking_only" OR COALESCE(p."tracking_only", false))) AS in_budget
FROM "accounts" a
LEFT JOIN "cards" c ON c."account_id" = a."id"
LEFT JOIN "payment_methods" m ON m."user_id" = c."user_id" AND m."code" = c."pays_with"
LEFT JOIN "accounts" p ON p."id" = m."from_account_id";
--> statement-breakpoint
CREATE OR REPLACE VIEW "real_entries" AS
SELECT e."transaction_id", e."date", e."category_id", e."amount_cents", e."user_id"
FROM "ledger_entries" e
JOIN "account_scope" s ON s."account_id" = e."account_id"
WHERE s."in_budget";
