-- Hand-written (ADR-018). The card's first bill is December 2026's, paid in January:
-- November's bill is still paid as F7.
UPDATE "cards" SET "starts_on" = '2026-12-01' WHERE "payment_method_code" = 'CC' AND "starts_on" = '2027-01-01';--> statement-breakpoint
-- Purchases already recorded from that day on get the bills and items syncBillItems would
-- write (parcelas.ts): parcela k on the bill of the purchase month + k - 1, equal parts
-- (integer division truncates, like Math.trunc), the leftover cents on the first.
INSERT INTO "card_bills" ("card_id", "month")
  SELECT DISTINCT c."id", to_char(t."date"::date + make_interval(months => k - 1), 'YYYY-MM')
  FROM "transactions" t
  JOIN "cards" c ON c."payment_method_code" = t."payment_method_code"
  CROSS JOIN generate_series(1, t."installments") k
  WHERE t."date" >= c."starts_on" AND NOT EXISTS (SELECT 1 FROM "bill_items" i WHERE i."transaction_id" = t."id")
  ON CONFLICT ("card_id", "month") DO NOTHING;--> statement-breakpoint
INSERT INTO "bill_items" ("transaction_id", "installment", "bill_id", "amount_cents")
  SELECT t."id", k, b."id",
    CASE WHEN k = 1 THEN t."amount_cents" - t."amount_cents" / t."installments" * (t."installments" - 1)
         ELSE t."amount_cents" / t."installments" END
  FROM "transactions" t
  JOIN "cards" c ON c."payment_method_code" = t."payment_method_code"
  CROSS JOIN generate_series(1, t."installments") k
  JOIN "card_bills" b ON b."card_id" = c."id" AND b."month" = to_char(t."date"::date + make_interval(months => k - 1), 'YYYY-MM')
  WHERE t."date" >= c."starts_on" AND NOT EXISTS (SELECT 1 FROM "bill_items" i WHERE i."transaction_id" = t."id");
