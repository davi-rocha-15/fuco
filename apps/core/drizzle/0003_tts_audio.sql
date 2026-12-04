ALTER TABLE "media" DROP CONSTRAINT "media_origin_ck";--> statement-breakpoint
ALTER TABLE "media" ADD COLUMN "tts_engine" text;--> statement-breakpoint
ALTER TABLE "media" ADD COLUMN "tts_voice" text;--> statement-breakpoint
ALTER TABLE "media" ADD COLUMN "duration_ms" integer;--> statement-breakpoint
ALTER TABLE "media" ADD CONSTRAINT "media_duration_ck" CHECK ("media"."duration_ms" is null or "media"."duration_ms" > 0);--> statement-breakpoint
ALTER TABLE "media" ADD CONSTRAINT "media_tts_ck" CHECK ("media"."origin" is distinct from 'tts' or ("media"."tts_engine" is not null and "media"."tts_voice" is not null and "media"."duration_ms" is not null));--> statement-breakpoint
ALTER TABLE "media" ADD CONSTRAINT "media_origin_ck" CHECK ("media"."origin" is null or "media"."origin" in ('shopee_api', 'generated', 'tts'));