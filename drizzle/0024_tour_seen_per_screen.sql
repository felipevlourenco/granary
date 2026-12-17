CREATE TABLE "tour_seen" (
	"user_id" text NOT NULL,
	"screen" text NOT NULL,
	"seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tour_seen_user_id_screen_pk" PRIMARY KEY("user_id","screen")
);
--> statement-breakpoint
ALTER TABLE "tour_seen" ADD CONSTRAINT "tour_seen_user_id_auth_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."auth_users"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
-- Hand-written (T137): everyone who exists today has found their way around, so every screen's tour counts as seen for them
-- (what 0023 did for Painel alone). Only a person who signs in from now on sees them.
INSERT INTO "tour_seen" ("user_id", "screen")
SELECT u."id", s."screen" FROM "auth_users" u
CROSS JOIN (VALUES ('dashboard'), ('transactions'), ('budget'), ('analysis'), ('cards'), ('investments'), ('setup'), ('settings')) AS s("screen");
--> statement-breakpoint
ALTER TABLE "auth_users" DROP COLUMN "tour_seen_at";
