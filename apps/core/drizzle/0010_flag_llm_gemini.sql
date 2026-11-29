ALTER TABLE "feature_flags" DROP CONSTRAINT "feature_flags_key_ck";--> statement-breakpoint
ALTER TABLE "feature_flags" ADD CONSTRAINT "feature_flags_key_ck" CHECK ("feature_flags"."key" in ('zero_mode', 'v1', 'v3', 'openseo', 'tiktok_shop', 'esteira_ml', 'aprovacao_automatica', 'llm_gemini'));--> statement-breakpoint
INSERT INTO "feature_flags" ("key", "enabled") VALUES ('llm_gemini', false) ON CONFLICT ("key") DO NOTHING;
