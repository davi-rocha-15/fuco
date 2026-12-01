ALTER TABLE "feature_flags" DROP CONSTRAINT "feature_flags_key_ck";--> statement-breakpoint
ALTER TABLE "schedule_items" DROP CONSTRAINT "schedule_items_status_ck";--> statement-breakpoint
ALTER TABLE "publications" ADD COLUMN "channel" text;--> statement-breakpoint
ALTER TABLE "publications" ADD COLUMN "dry_run" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "publications" ADD COLUMN "payload" jsonb;--> statement-breakpoint
ALTER TABLE "schedule_items" ADD COLUMN "product_id" uuid;--> statement-breakpoint
ALTER TABLE "schedule_items" ADD COLUMN "channel" text;--> statement-breakpoint
ALTER TABLE "schedule_items" ADD COLUMN "day" text;--> statement-breakpoint
ALTER TABLE "schedule_items" ADD COLUMN "reason" text;--> statement-breakpoint
ALTER TABLE "schedule_items" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "schedule_items" ADD CONSTRAINT "schedule_items_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "schedule_items_product_channel_idx" ON "schedule_items" USING btree ("product_id","channel","scheduled_at");--> statement-breakpoint
CREATE INDEX "schedule_items_day_idx" ON "schedule_items" USING btree ("day","channel");--> statement-breakpoint
CREATE UNIQUE INDEX "schedule_items_package_channel_uq" ON "schedule_items" USING btree ("package_id","channel") WHERE "schedule_items"."channel" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "schedule_items_channel_slot_uq" ON "schedule_items" USING btree ("channel","scheduled_at") WHERE "schedule_items"."channel" is not null and "schedule_items"."status" in ('scheduled', 'publishing', 'published');--> statement-breakpoint
ALTER TABLE "feature_flags" ADD CONSTRAINT "feature_flags_key_ck" CHECK ("feature_flags"."key" in ('zero_mode', 'v1', 'v3', 'openseo', 'tiktok_shop', 'esteira_ml', 'aprovacao_automatica', 'llm_gemini', 'canal_whatsapp', 'canal_instagram_reels', 'canal_instagram_stories', 'canal_tiktok'));--> statement-breakpoint
ALTER TABLE "publications" ADD CONSTRAINT "publications_channel_ck" CHECK ("publications"."channel" is null or "publications"."channel" in ('whatsapp', 'instagram_reels', 'instagram_stories', 'tiktok'));--> statement-breakpoint
ALTER TABLE "schedule_items" ADD CONSTRAINT "schedule_items_channel_ck" CHECK ("schedule_items"."channel" is null or "schedule_items"."channel" in ('whatsapp', 'instagram_reels', 'instagram_stories', 'tiktok'));--> statement-breakpoint
ALTER TABLE "schedule_items" ADD CONSTRAINT "schedule_items_status_ck" CHECK ("schedule_items"."status" in ('scheduled', 'paused', 'publishing', 'published', 'failed', 'cancelled', 'skipped', 'changed'));--> statement-breakpoint
INSERT INTO "feature_flags" ("key", "enabled") VALUES ('canal_whatsapp', false), ('canal_instagram_reels', false), ('canal_instagram_stories', false), ('canal_tiktok', false) ON CONFLICT ("key") DO NOTHING;
