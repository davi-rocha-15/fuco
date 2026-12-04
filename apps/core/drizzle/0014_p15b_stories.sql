ALTER TABLE "creatives" DROP CONSTRAINT "creatives_kind_ck";--> statement-breakpoint
ALTER TABLE "feature_flags" DROP CONSTRAINT "feature_flags_key_ck";--> statement-breakpoint
ALTER TABLE "render_jobs" DROP CONSTRAINT "render_jobs_kind_ck";--> statement-breakpoint
ALTER TABLE "creatives" ADD CONSTRAINT "creatives_kind_ck" CHECK ("creatives"."kind" in ('photo', 'v1', 'v2', 'v3', 'story'));--> statement-breakpoint
ALTER TABLE "feature_flags" ADD CONSTRAINT "feature_flags_key_ck" CHECK ("feature_flags"."key" in ('zero_mode', 'v1', 'v3', 'openseo', 'tiktok_shop', 'esteira_ml', 'aprovacao_automatica', 'llm_gemini', 'canal_whatsapp', 'canal_instagram_reels', 'canal_instagram_stories', 'canal_tiktok', 'whatsapp_grupo_real', 'instagram_1o_reel', 'instagram_1o_story'));--> statement-breakpoint
ALTER TABLE "render_jobs" ADD CONSTRAINT "render_jobs_kind_ck" CHECK ("render_jobs"."kind" in ('v2', 'story'));--> statement-breakpoint
INSERT INTO "feature_flags" ("key", "enabled") VALUES ('instagram_1o_story', false) ON CONFLICT ("key") DO NOTHING;
