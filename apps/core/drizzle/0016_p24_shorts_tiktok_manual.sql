ALTER TABLE "feature_flags" DROP CONSTRAINT "feature_flags_key_ck";--> statement-breakpoint
ALTER TABLE "publications" DROP CONSTRAINT "publications_channel_ck";--> statement-breakpoint
ALTER TABLE "schedule_items" DROP CONSTRAINT "schedule_items_channel_ck";--> statement-breakpoint
ALTER TABLE "publications" ADD COLUMN "manual_status" text;--> statement-breakpoint
ALTER TABLE "publications" ADD COLUMN "manual_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "feature_flags" ADD CONSTRAINT "feature_flags_key_ck" CHECK ("feature_flags"."key" in ('zero_mode', 'v1', 'v3', 'openseo', 'tiktok_shop', 'esteira_ml', 'aprovacao_automatica', 'llm_gemini', 'canal_whatsapp', 'canal_instagram_reels', 'canal_instagram_stories', 'canal_tiktok', 'whatsapp_grupo_real', 'instagram_1o_reel', 'instagram_1o_story', 'canal_youtube_shorts', 'canal_tiktok_manual', 'youtube_1o_short'));--> statement-breakpoint
ALTER TABLE "publications" ADD CONSTRAINT "publications_manual_status_ck" CHECK ("publications"."manual_status" is null or "publications"."manual_status" in ('enviado', 'postado', 'pulado'));--> statement-breakpoint
ALTER TABLE "publications" ADD CONSTRAINT "publications_channel_ck" CHECK ("publications"."channel" is null or "publications"."channel" in ('whatsapp', 'instagram_reels', 'instagram_stories', 'tiktok', 'youtube_shorts', 'tiktok_manual'));--> statement-breakpoint
ALTER TABLE "schedule_items" ADD CONSTRAINT "schedule_items_channel_ck" CHECK ("schedule_items"."channel" is null or "schedule_items"."channel" in ('whatsapp', 'instagram_reels', 'instagram_stories', 'tiktok', 'youtube_shorts', 'tiktok_manual'));--> statement-breakpoint
INSERT INTO "feature_flags" ("key", "enabled") VALUES ('canal_youtube_shorts', false), ('canal_tiktok_manual', false), ('youtube_1o_short', false) ON CONFLICT ("key") DO NOTHING;
