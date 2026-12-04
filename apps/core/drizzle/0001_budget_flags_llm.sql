CREATE TABLE "llm_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"day" date NOT NULL,
	"agent" text NOT NULL,
	"requested_model" text NOT NULL,
	"quota_model" text NOT NULL,
	"count" integer NOT NULL,
	"kind" text NOT NULL,
	"http_status" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "llm_requests_count_ck" CHECK ("llm_requests"."count" >= 1),
	CONSTRAINT "llm_requests_kind_ck" CHECK ("llm_requests"."kind" in ('authorized', 'recorded'))
);
--> statement-breakpoint
CREATE TABLE "llm_usage" (
	"day" date NOT NULL,
	"quota_model" text NOT NULL,
	"used" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "llm_usage_day_quota_model_pk" PRIMARY KEY("day","quota_model"),
	CONSTRAINT "llm_usage_used_ck" CHECK ("llm_usage"."used" >= 0)
);
--> statement-breakpoint
ALTER TABLE "spend_ledger" ADD COLUMN "ref" text;--> statement-breakpoint
CREATE INDEX "llm_requests_day_idx" ON "llm_requests" USING btree ("day","quota_model");--> statement-breakpoint
ALTER TABLE "feature_flags" ADD CONSTRAINT "feature_flags_key_ck" CHECK ("feature_flags"."key" in ('zero_mode', 'v1', 'v3', 'openseo', 'tiktok_shop', 'esteira_ml'));--> statement-breakpoint
ALTER TABLE "spend_ledger" ADD CONSTRAINT "spend_ledger_feature_ck" CHECK ("spend_ledger"."feature" in ('v1', 'v3', 'openseo', 'llm_paid'));--> statement-breakpoint
-- Flags padrão da Fase 1 (P05): modo zero ligado, o resto desligado.
INSERT INTO "feature_flags" ("key", "enabled") VALUES
	('zero_mode', true), ('v1', false), ('v3', false), ('openseo', false), ('tiktok_shop', false), ('esteira_ml', false)
ON CONFLICT ("key") DO NOTHING;
