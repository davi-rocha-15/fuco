ALTER TABLE "media" DROP CONSTRAINT "media_render_ck";--> statement-breakpoint
ALTER TABLE "render_jobs" ADD COLUMN "preview_media_id" uuid;--> statement-breakpoint
ALTER TABLE "render_jobs" ADD CONSTRAINT "render_jobs_preview_media_id_media_id_fk" FOREIGN KEY ("preview_media_id") REFERENCES "public"."media"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media" ADD CONSTRAINT "media_render_ck" CHECK ("media"."origin" is distinct from 'render' or ("media"."kind" in ('video', 'preview') and "media"."duration_ms" is not null));