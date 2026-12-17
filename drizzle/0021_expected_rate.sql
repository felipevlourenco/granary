ALTER TABLE "accounts" ADD COLUMN "expected_rate" numeric(5, 2);--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_expected_rate" CHECK ("accounts"."expected_rate" IS NULL OR "accounts"."expected_rate" BETWEEN 0 AND 100);
