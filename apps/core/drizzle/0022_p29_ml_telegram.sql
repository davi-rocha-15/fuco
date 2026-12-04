ALTER TABLE "media" DROP CONSTRAINT "media_origin_ck";--> statement-breakpoint
ALTER TABLE "agent_candidates" ADD COLUMN "platform" text DEFAULT 'shopee' NOT NULL;--> statement-breakpoint
ALTER TABLE "agent_candidates" ADD COLUMN "affiliate_url" text;--> statement-breakpoint
ALTER TABLE "agent_candidates" ADD COLUMN "source_url" text;--> statement-breakpoint
ALTER TABLE "agent_candidates" ADD CONSTRAINT "agent_candidates_platform_ck" CHECK ("agent_candidates"."platform" in ('shopee', 'ml', 'tiktok'));--> statement-breakpoint
ALTER TABLE "media" ADD CONSTRAINT "media_origin_ck" CHECK ("media"."origin" is null or "media"."origin" in ('shopee_api', 'generated', 'tts', 'render', 'animado', 'ml_pagina'));