ALTER TABLE "auth_users" ADD COLUMN "tour_seen_at" timestamp with time zone;--> statement-breakpoint
-- Hand-written (T127): everyone who exists today has found their way around; only a person who signs in from now on sees the tour.
UPDATE "auth_users" SET "tour_seen_at" = now();
