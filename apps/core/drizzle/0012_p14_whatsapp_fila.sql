CREATE TABLE "whatsapp_envios" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"at" timestamp with time zone NOT NULL,
	"group_jid" text NOT NULL,
	"alvo" text NOT NULL,
	"schedule_item_id" uuid,
	"ok" boolean NOT NULL,
	"external_id" text,
	"error" text,
	CONSTRAINT "whatsapp_envios_alvo_ck" CHECK ("whatsapp_envios"."alvo" in ('teste', 'real'))
);
--> statement-breakpoint
ALTER TABLE "feature_flags" DROP CONSTRAINT "feature_flags_key_ck";--> statement-breakpoint
ALTER TABLE "schedule_items" DROP CONSTRAINT "schedule_items_status_ck";--> statement-breakpoint
ALTER TABLE "whatsapp_envios" ADD CONSTRAINT "whatsapp_envios_schedule_item_id_schedule_items_id_fk" FOREIGN KEY ("schedule_item_id") REFERENCES "public"."schedule_items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "whatsapp_envios_at_idx" ON "whatsapp_envios" USING btree ("at");--> statement-breakpoint
ALTER TABLE "feature_flags" ADD CONSTRAINT "feature_flags_key_ck" CHECK ("feature_flags"."key" in ('zero_mode', 'v1', 'v3', 'openseo', 'tiktok_shop', 'esteira_ml', 'aprovacao_automatica', 'llm_gemini', 'canal_whatsapp', 'canal_instagram_reels', 'canal_instagram_stories', 'canal_tiktok', 'whatsapp_grupo_real'));--> statement-breakpoint
ALTER TABLE "schedule_items" ADD CONSTRAINT "schedule_items_status_ck" CHECK ("schedule_items"."status" in ('queued', 'scheduled', 'paused', 'publishing', 'published', 'failed', 'cancelled', 'skipped', 'changed'));--> statement-breakpoint
INSERT INTO "feature_flags" ("key", "enabled") VALUES ('whatsapp_grupo_real', false) ON CONFLICT ("key") DO NOTHING;
