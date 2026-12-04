CREATE TABLE "animado_lotes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"sent_at" timestamp with time zone,
	"send_attempts" integer DEFAULT 0 NOT NULL,
	"send_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "animado_lotes_status_ck" CHECK ("animado_lotes"."status" in ('pending', 'sent'))
);
--> statement-breakpoint
CREATE TABLE "creative_products" (
	"creative_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"position" integer NOT NULL,
	CONSTRAINT "creative_products_creative_id_product_id_pk" PRIMARY KEY("creative_id","product_id"),
	CONSTRAINT "creative_products_position_ck" CHECK ("creative_products"."position" >= 0)
);
--> statement-breakpoint
ALTER TABLE "creatives" DROP CONSTRAINT "creatives_kind_ck";--> statement-breakpoint
ALTER TABLE "media" DROP CONSTRAINT "media_origin_ck";--> statement-breakpoint
DROP INDEX "schedule_items_package_channel_uq";--> statement-breakpoint
ALTER TABLE "creatives" ADD COLUMN "modelo" text;--> statement-breakpoint
ALTER TABLE "creatives" ADD COLUMN "sha256" text;--> statement-breakpoint
ALTER TABLE "creatives" ADD COLUMN "legenda" text;--> statement-breakpoint
ALTER TABLE "creatives" ADD COLUMN "lote_id" uuid;--> statement-breakpoint
ALTER TABLE "creatives" ADD COLUMN "decided_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "schedule_items" ADD COLUMN "creative_id" uuid;--> statement-breakpoint
ALTER TABLE "creative_products" ADD CONSTRAINT "creative_products_creative_id_creatives_id_fk" FOREIGN KEY ("creative_id") REFERENCES "public"."creatives"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_products" ADD CONSTRAINT "creative_products_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "creative_products_position_uq" ON "creative_products" USING btree ("creative_id","position");--> statement-breakpoint
CREATE INDEX "creative_products_product_idx" ON "creative_products" USING btree ("product_id");--> statement-breakpoint
ALTER TABLE "creatives" ADD CONSTRAINT "creatives_lote_id_animado_lotes_id_fk" FOREIGN KEY ("lote_id") REFERENCES "public"."animado_lotes"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_items" ADD CONSTRAINT "schedule_items_creative_id_creatives_id_fk" FOREIGN KEY ("creative_id") REFERENCES "public"."creatives"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "creatives_sha256_uq" ON "creatives" USING btree ("sha256") WHERE "creatives"."sha256" is not null;--> statement-breakpoint
CREATE INDEX "creatives_lote_idx" ON "creatives" USING btree ("lote_id");--> statement-breakpoint
CREATE UNIQUE INDEX "schedule_items_creative_channel_uq" ON "schedule_items" USING btree ("creative_id","channel") WHERE "schedule_items"."creative_id" is not null and "schedule_items"."status" in ('queued', 'scheduled', 'paused', 'publishing', 'published');--> statement-breakpoint
CREATE UNIQUE INDEX "schedule_items_package_channel_uq" ON "schedule_items" USING btree ("package_id","channel") WHERE "schedule_items"."channel" is not null and "schedule_items"."creative_id" is null;--> statement-breakpoint
ALTER TABLE "creatives" ADD CONSTRAINT "creatives_animado_ck" CHECK ("creatives"."kind" <> 'animado' or ("creatives"."modelo" is not null and "creatives"."sha256" is not null and "creatives"."media_id" is not null and "creatives"."legenda" is not null));--> statement-breakpoint
ALTER TABLE "creatives" ADD CONSTRAINT "creatives_modelo_ck" CHECK ("creatives"."modelo" is null or "creatives"."modelo" in ('A', 'B', 'C', 'D'));--> statement-breakpoint
ALTER TABLE "creatives" ADD CONSTRAINT "creatives_kind_ck" CHECK ("creatives"."kind" in ('photo', 'v1', 'v2', 'v3', 'story', 'animado'));--> statement-breakpoint
ALTER TABLE "media" ADD CONSTRAINT "media_animado_ck" CHECK ("media"."origin" is distinct from 'animado' or ("media"."kind" = 'video' and "media"."duration_ms" is not null));--> statement-breakpoint
ALTER TABLE "media" ADD CONSTRAINT "media_origin_ck" CHECK ("media"."origin" is null or "media"."origin" in ('shopee_api', 'generated', 'tts', 'render', 'animado'));