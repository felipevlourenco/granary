-- Hand-written (T76): who owns what. Rows with no owner go to the one user there is; on a database with no user at all
-- (a fresh one) the rows 0001–0009 seeded are not anyone's, and each user now gets their own set (T63), so they go.
-- With several users and unowned rows nothing is guessed: SET NOT NULL below fails and the owner is chosen by hand.
--> statement-breakpoint
UPDATE "accounts" SET "user_id" = (SELECT "id" FROM "auth_users") WHERE "user_id" IS NULL AND (SELECT count(*) FROM "auth_users") = 1;
--> statement-breakpoint
UPDATE "payment_methods" SET "user_id" = (SELECT "id" FROM "auth_users") WHERE "user_id" IS NULL AND (SELECT count(*) FROM "auth_users") = 1;
--> statement-breakpoint
UPDATE "category_groups" SET "user_id" = (SELECT "id" FROM "auth_users") WHERE "user_id" IS NULL AND (SELECT count(*) FROM "auth_users") = 1;
--> statement-breakpoint
UPDATE "categories" SET "user_id" = (SELECT "id" FROM "auth_users") WHERE "user_id" IS NULL AND (SELECT count(*) FROM "auth_users") = 1;
--> statement-breakpoint
UPDATE "transactions" SET "user_id" = (SELECT "id" FROM "auth_users") WHERE "user_id" IS NULL AND (SELECT count(*) FROM "auth_users") = 1;
--> statement-breakpoint
UPDATE "cards" SET "user_id" = (SELECT "id" FROM "auth_users") WHERE "user_id" IS NULL AND (SELECT count(*) FROM "auth_users") = 1;
--> statement-breakpoint
UPDATE "budget_entries" SET "user_id" = (SELECT "id" FROM "auth_users") WHERE "user_id" IS NULL AND (SELECT count(*) FROM "auth_users") = 1;
--> statement-breakpoint
UPDATE "savings_goals" SET "user_id" = (SELECT "id" FROM "auth_users") WHERE "user_id" IS NULL AND (SELECT count(*) FROM "auth_users") = 1;
--> statement-breakpoint
UPDATE "investment_assets" SET "user_id" = (SELECT "id" FROM "auth_users") WHERE "user_id" IS NULL AND (SELECT count(*) FROM "auth_users") = 1;
--> statement-breakpoint
DELETE FROM "bill_items" WHERE (SELECT count(*) FROM "auth_users") = 0;
--> statement-breakpoint
DELETE FROM "card_bills" WHERE (SELECT count(*) FROM "auth_users") = 0;
--> statement-breakpoint
DELETE FROM "transactions" WHERE "user_id" IS NULL AND (SELECT count(*) FROM "auth_users") = 0;
--> statement-breakpoint
DELETE FROM "budget_entries" WHERE "user_id" IS NULL AND (SELECT count(*) FROM "auth_users") = 0;
--> statement-breakpoint
DELETE FROM "savings_goals" WHERE "user_id" IS NULL AND (SELECT count(*) FROM "auth_users") = 0;
--> statement-breakpoint
DELETE FROM "investment_balances" WHERE (SELECT count(*) FROM "auth_users") = 0;
--> statement-breakpoint
DELETE FROM "investment_assets" WHERE "user_id" IS NULL AND (SELECT count(*) FROM "auth_users") = 0;
--> statement-breakpoint
DELETE FROM "cards" WHERE "user_id" IS NULL AND (SELECT count(*) FROM "auth_users") = 0;
--> statement-breakpoint
DELETE FROM "categories" WHERE "user_id" IS NULL AND (SELECT count(*) FROM "auth_users") = 0;
--> statement-breakpoint
DELETE FROM "category_groups" WHERE "user_id" IS NULL AND (SELECT count(*) FROM "auth_users") = 0;
--> statement-breakpoint
DELETE FROM "payment_methods" WHERE "user_id" IS NULL AND (SELECT count(*) FROM "auth_users") = 0;
--> statement-breakpoint
DELETE FROM "accounts" WHERE "user_id" IS NULL AND (SELECT count(*) FROM "auth_users") = 0;
--> statement-breakpoint
-- Hand-written (T76): is_card_method takes the user too. The two checks that call it go first, and come back below.
--> statement-breakpoint
ALTER TABLE "transactions" DROP CONSTRAINT "transactions_amount_sign";
--> statement-breakpoint
ALTER TABLE "transactions" DROP CONSTRAINT "transactions_installments";
--> statement-breakpoint
CREATE FUNCTION "is_card_method"(uid text, code text) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT EXISTS (SELECT 1 FROM "payment_methods" WHERE "user_id" = $1 AND "code" = $2 AND "kind" = 'card') $$;
--> statement-breakpoint
DROP FUNCTION "is_card_method"(text);
--> statement-breakpoint
ALTER TABLE "accounts" DROP CONSTRAINT "accounts_slug_unique";
--> statement-breakpoint
ALTER TABLE "cards" DROP CONSTRAINT "cards_name_unique";
--> statement-breakpoint
ALTER TABLE "cards" DROP CONSTRAINT "cards_payment_method_code_unique";
--> statement-breakpoint
ALTER TABLE "categories" DROP CONSTRAINT "categories_code_unique";
--> statement-breakpoint
ALTER TABLE "category_groups" DROP CONSTRAINT "category_groups_name_unique";
--> statement-breakpoint
ALTER TABLE "investment_assets" DROP CONSTRAINT "investment_assets_name_unique";
--> statement-breakpoint
ALTER TABLE "budget_entries" DROP CONSTRAINT "budget_entries_category_id_categories_id_fk";
--> statement-breakpoint
ALTER TABLE "cards" DROP CONSTRAINT "cards_payment_method_code_payment_methods_code_fk";
--> statement-breakpoint
ALTER TABLE "cards" DROP CONSTRAINT "cards_account_id_accounts_id_fk";
--> statement-breakpoint
ALTER TABLE "cards" DROP CONSTRAINT "cards_pays_with_payment_methods_code_fk";
--> statement-breakpoint
ALTER TABLE "categories" DROP CONSTRAINT "categories_group_id_category_groups_id_fk";
--> statement-breakpoint
ALTER TABLE "payment_methods" DROP CONSTRAINT "payment_methods_from_account_id_accounts_id_fk";
--> statement-breakpoint
ALTER TABLE "payment_methods" DROP CONSTRAINT "payment_methods_to_account_id_accounts_id_fk";
--> statement-breakpoint
ALTER TABLE "transactions" DROP CONSTRAINT "transactions_category_id_categories_id_fk";
--> statement-breakpoint
ALTER TABLE "transactions" DROP CONSTRAINT "transactions_payment_method_code_payment_methods_code_fk";
--> statement-breakpoint
ALTER TABLE "transactions" DROP CONSTRAINT "transactions_from_account_id_accounts_id_fk";
--> statement-breakpoint
ALTER TABLE "transactions" DROP CONSTRAINT "transactions_to_account_id_accounts_id_fk";
--> statement-breakpoint
ALTER TABLE "payment_methods" DROP CONSTRAINT "payment_methods_pkey";
--> statement-breakpoint
ALTER TABLE "savings_goals" DROP CONSTRAINT "savings_goals_pkey";
--> statement-breakpoint
DROP INDEX "accounts_name_lower";
--> statement-breakpoint
ALTER TABLE "accounts" ALTER COLUMN "user_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "budget_entries" ALTER COLUMN "user_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "cards" ALTER COLUMN "user_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "categories" ALTER COLUMN "user_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "category_groups" ALTER COLUMN "user_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "investment_assets" ALTER COLUMN "user_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "payment_methods" ALTER COLUMN "user_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "savings_goals" ALTER COLUMN "user_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "transactions" ALTER COLUMN "user_id" SET NOT NULL;
--> statement-breakpoint
ALTER TABLE "payment_methods" ADD CONSTRAINT "payment_methods_user_id_code_pk" PRIMARY KEY("user_id","code");
--> statement-breakpoint
ALTER TABLE "savings_goals" ADD CONSTRAINT "savings_goals_user_id_year_pk" PRIMARY KEY("user_id","year");
--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_user_id_id" UNIQUE("user_id","id");
--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_user_slug" UNIQUE("user_id","slug");
--> statement-breakpoint
ALTER TABLE "cards" ADD CONSTRAINT "cards_user_name" UNIQUE("user_id","name");
--> statement-breakpoint
ALTER TABLE "cards" ADD CONSTRAINT "cards_user_method" UNIQUE("user_id","payment_method_code");
--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_user_code" UNIQUE("user_id","code");
--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_user_id_id" UNIQUE("user_id","id");
--> statement-breakpoint
ALTER TABLE "category_groups" ADD CONSTRAINT "category_groups_user_name" UNIQUE("user_id","name");
--> statement-breakpoint
ALTER TABLE "category_groups" ADD CONSTRAINT "category_groups_user_id_id" UNIQUE("user_id","id");
--> statement-breakpoint
ALTER TABLE "investment_assets" ADD CONSTRAINT "investment_assets_user_name" UNIQUE("user_id","name");
--> statement-breakpoint
ALTER TABLE "budget_entries" ADD CONSTRAINT "budget_entries_user_id_category_id_categories_user_id_id_fk" FOREIGN KEY ("user_id","category_id") REFERENCES "public"."categories"("user_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "cards" ADD CONSTRAINT "cards_user_id_payment_method_code_payment_methods_user_id_code_fk" FOREIGN KEY ("user_id","payment_method_code") REFERENCES "public"."payment_methods"("user_id","code") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "cards" ADD CONSTRAINT "cards_user_id_pays_with_payment_methods_user_id_code_fk" FOREIGN KEY ("user_id","pays_with") REFERENCES "public"."payment_methods"("user_id","code") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "cards" ADD CONSTRAINT "cards_user_id_account_id_accounts_user_id_id_fk" FOREIGN KEY ("user_id","account_id") REFERENCES "public"."accounts"("user_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_user_id_group_id_category_groups_user_id_id_fk" FOREIGN KEY ("user_id","group_id") REFERENCES "public"."category_groups"("user_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "payment_methods" ADD CONSTRAINT "payment_methods_user_id_from_account_id_accounts_user_id_id_fk" FOREIGN KEY ("user_id","from_account_id") REFERENCES "public"."accounts"("user_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "payment_methods" ADD CONSTRAINT "payment_methods_user_id_to_account_id_accounts_user_id_id_fk" FOREIGN KEY ("user_id","to_account_id") REFERENCES "public"."accounts"("user_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_user_id_category_id_categories_user_id_id_fk" FOREIGN KEY ("user_id","category_id") REFERENCES "public"."categories"("user_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_user_id_payment_method_code_payment_methods_user_id_code_fk" FOREIGN KEY ("user_id","payment_method_code") REFERENCES "public"."payment_methods"("user_id","code") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_user_id_from_account_id_accounts_user_id_id_fk" FOREIGN KEY ("user_id","from_account_id") REFERENCES "public"."accounts"("user_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_user_id_to_account_id_accounts_user_id_id_fk" FOREIGN KEY ("user_id","to_account_id") REFERENCES "public"."accounts"("user_id","id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "accounts_user_name_lower" ON "accounts" USING btree ("user_id",lower("name"));
--> statement-breakpoint
CREATE UNIQUE INDEX "categories_user_role" ON "categories" USING btree ("user_id","role") WHERE "categories"."role" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_amount_sign" CHECK ("transactions"."amount_cents" > 0 OR ("transactions"."amount_cents" < 0 AND is_card_method("transactions"."user_id", "transactions"."payment_method_code") AND "transactions"."installments" = 1));
--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_installments" CHECK ("transactions"."installments" BETWEEN 1 AND 48 AND ("transactions"."installments" = 1 OR is_card_method("transactions"."user_id", "transactions"."payment_method_code")));
--> statement-breakpoint
-- Hand-written (T76): the views carry the owner, and join a transaction to the same user's method.
--> statement-breakpoint
CREATE OR REPLACE VIEW "real_entries" AS
SELECT t."id" AS transaction_id, t."date", t."category_id", t."amount_cents", t."user_id"
FROM "transactions" t
WHERE NOT EXISTS (SELECT 1 FROM "bill_items" i WHERE i."transaction_id" = t."id")
UNION ALL
SELECT t."id" AS transaction_id, to_char((t."date")::date + make_interval(months => (i."installment" - 1)), 'YYYY-MM-DD') AS date, t."category_id", i."amount_cents", t."user_id"
FROM "bill_items" i
JOIN "transactions" t ON t."id" = i."transaction_id";
--> statement-breakpoint
CREATE OR REPLACE VIEW "account_moves" AS
SELECT t."id" AS transaction_id, t."date", t."amount_cents",
       COALESCE(t."from_account_id", m."from_account_id") AS from_account_id,
       COALESCE(t."to_account_id", m."to_account_id") AS to_account_id,
       t."user_id"
FROM "transactions" t
JOIN "payment_methods" m ON m."user_id" = t."user_id" AND m."code" = t."payment_method_code";
