CREATE TABLE "investment_values" (
	"account_id" integer NOT NULL,
	"year" integer NOT NULL,
	"month" integer NOT NULL,
	"balance_cents" integer NOT NULL,
	CONSTRAINT "investment_values_account_id_year_month_pk" PRIMARY KEY("account_id","year","month"),
	CONSTRAINT "investment_values_month" CHECK ("investment_values"."month" BETWEEN 1 AND 12)
);
--> statement-breakpoint
ALTER TABLE "accounts" DROP CONSTRAINT "accounts_currency";--> statement-breakpoint
ALTER TABLE "accounts" ADD COLUMN "glyph" text;--> statement-breakpoint
ALTER TABLE "investment_values" ADD CONSTRAINT "investment_values_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_currency" CHECK ("accounts"."currency" IN ('EUR', 'BRL', 'USD'));--> statement-breakpoint
-- Hand-written (T128): each investment asset becomes an investment account in EUR, its monthly balances the account's values.
-- A name that another account already has gets " (2)". The old tables are dropped by the next migration.
DO $$
DECLARE
  r record;
  new_id integer;
  new_name text;
  first_year integer;
  first_month integer;
BEGIN
  FOR r IN SELECT * FROM investment_assets ORDER BY id LOOP
    new_name := r.name;
    IF EXISTS (SELECT 1 FROM accounts a WHERE a.user_id = r.user_id AND lower(a.name) = lower(new_name)) THEN
      new_name := r.name || ' (2)';
    END IF;
    SELECT b.year, b.month INTO first_year, first_month FROM investment_balances b WHERE b.asset_id = r.id ORDER BY b.year, b.month LIMIT 1;
    INSERT INTO accounts (user_id, name, type, currency, sort_order, opening_balance_cents, opening_date, archived_at)
    VALUES (
      r.user_id, new_name, 'investment', 'EUR',
      (SELECT coalesce(max(a.sort_order), 0) + 1 FROM accounts a WHERE a.user_id = r.user_id),
      r.initial_balance_cents,
      CASE WHEN first_year IS NULL THEN to_char(current_date, 'YYYY-MM-DD') ELSE format('%s-%s-01', first_year, lpad(first_month::text, 2, '0')) END,
      r.archived_at
    )
    RETURNING id INTO new_id;
    INSERT INTO investment_values (account_id, year, month, balance_cents)
    SELECT new_id, b.year, b.month, b.balance_cents FROM investment_balances b WHERE b.asset_id = r.id;
  END LOOP;
END $$;
