CREATE TABLE "render_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"kind" text DEFAULT 'v2' NOT NULL,
	"platform" text,
	"status" text DEFAULT 'queued' NOT NULL,
	"props" jsonb NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"error" text,
	"media_id" uuid,
	"creative_id" uuid,
	"render_ms" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	CONSTRAINT "render_jobs_kind_ck" CHECK ("render_jobs"."kind" in ('v2')),
	CONSTRAINT "render_jobs_status_ck" CHECK ("render_jobs"."status" in ('queued', 'running', 'done', 'failed')),
	CONSTRAINT "render_jobs_platform_ck" CHECK ("render_jobs"."platform" is null or "render_jobs"."platform" in ('shopee', 'ml', 'tiktok')),
	CONSTRAINT "render_jobs_attempts_ck" CHECK ("render_jobs"."attempts" >= 0)
);
--> statement-breakpoint
ALTER TABLE "media" DROP CONSTRAINT "media_origin_ck";--> statement-breakpoint
ALTER TABLE "render_jobs" ADD CONSTRAINT "render_jobs_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "render_jobs" ADD CONSTRAINT "render_jobs_media_id_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "render_jobs" ADD CONSTRAINT "render_jobs_creative_id_creatives_id_fk" FOREIGN KEY ("creative_id") REFERENCES "public"."creatives"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "render_jobs_queue_idx" ON "render_jobs" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "render_jobs_product_idx" ON "render_jobs" USING btree ("product_id");--> statement-breakpoint
CREATE UNIQUE INDEX "render_jobs_one_running_uq" ON "render_jobs" USING btree ((true)) WHERE "render_jobs"."status" = 'running';--> statement-breakpoint
ALTER TABLE "media" ADD CONSTRAINT "media_render_ck" CHECK ("media"."origin" is distinct from 'render' or ("media"."kind" = 'video' and "media"."duration_ms" is not null));--> statement-breakpoint
ALTER TABLE "media" ADD CONSTRAINT "media_origin_ck" CHECK ("media"."origin" is null or "media"."origin" in ('shopee_api', 'generated', 'tts', 'render'));