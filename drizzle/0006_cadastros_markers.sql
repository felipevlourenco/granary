ALTER TABLE "accounts" ADD COLUMN "type" text DEFAULT 'account' NOT NULL;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "sort_order" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "categories" ADD COLUMN "role" text;--> statement-breakpoint
ALTER TABLE "categories" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "category_groups" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "payment_methods" ADD COLUMN "kind" text DEFAULT 'spend' NOT NULL;--> statement-breakpoint
ALTER TABLE "payment_methods" ADD COLUMN "archived_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_type" CHECK ("accounts"."type" IN ('account', 'cash', 'investment', 'card'));--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_role" CHECK ("categories"."role" IS NULL OR "categories"."role" IN ('card_bill_payment'));--> statement-breakpoint
ALTER TABLE "payment_methods" ADD CONSTRAINT "payment_methods_kind" CHECK ("payment_methods"."kind" IN ('spend', 'income', 'transfer', 'card'));
--> statement-breakpoint
-- Hand-written (T55): today's rows get the values the new columns stand for. Only adds and fills,
-- so the code that is live keeps working.
UPDATE "accounts" SET "sort_order" = "id";--> statement-breakpoint
UPDATE "accounts" SET "type" = 'card' WHERE "slug" = 'cartaoCredito';--> statement-breakpoint
UPDATE "accounts" SET "type" = 'investment' WHERE "slug" = 'investimento';--> statement-breakpoint
-- What a method does: card when it feeds the card account, else by its legs.
UPDATE "payment_methods" SET "kind" = CASE
  WHEN "code" IN (SELECT "payment_method_code" FROM "cards")
    OR "to_account_id" IN (SELECT "id" FROM "accounts" WHERE "slug" = 'cartaoCredito') THEN 'card'
  WHEN "from_account_id" IS NOT NULL AND "to_account_id" IS NOT NULL THEN 'transfer'
  WHEN "to_account_id" IS NOT NULL THEN 'income'
  ELSE 'spend' END;--> statement-breakpoint
-- PC (parcelas) is a field of CC since ADR-018: archived instead of "retired by name".
UPDATE "payment_methods" SET "archived_at" = now() WHERE "code" = 'PC';--> statement-breakpoint
-- The category the app pays card bills with (ADR-018).
UPDATE "categories" SET "role" = 'card_bill_payment' WHERE "code" = 'F10';
