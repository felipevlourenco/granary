CREATE TABLE "savings_goals" (
	"year" integer PRIMARY KEY NOT NULL,
	"cents" integer NOT NULL,
	CONSTRAINT "savings_goals_cents" CHECK ("savings_goals"."cents" >= 0)
);
