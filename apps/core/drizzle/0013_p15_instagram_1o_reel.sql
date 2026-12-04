ALTER TABLE "feature_flags" DROP CONSTRAINT "feature_flags_key_ck";--> statement-breakpoint
ALTER TABLE "feature_flags" ADD CONSTRAINT "feature_flags_key_ck" CHECK ("feature_flags"."key" in ('zero_mode', 'v1', 'v3', 'openseo', 'tiktok_shop', 'esteira_ml', 'aprovacao_automatica', 'llm_gemini', 'canal_whatsapp', 'canal_instagram_reels', 'canal_instagram_stories', 'canal_tiktok', 'whatsapp_grupo_real', 'instagram_1o_reel'));--> statement-breakpoint
INSERT INTO "feature_flags" ("key", "enabled") VALUES ('instagram_1o_reel', false) ON CONFLICT ("key") DO NOTHING;
