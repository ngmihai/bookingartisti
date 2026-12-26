CREATE TABLE "ask_daily_usage" (
	"day" date PRIMARY KEY NOT NULL,
	"calls" integer NOT NULL,
	"reserved_cents" integer NOT NULL
);
