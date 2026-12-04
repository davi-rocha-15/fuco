ALTER TABLE "approval_items" DROP CONSTRAINT "approval_items_status_ck";--> statement-breakpoint
ALTER TABLE "approval_packages" DROP CONSTRAINT "approval_packages_status_ck";--> statement-breakpoint
UPDATE "approval_items" SET "status" = 'regenerate' WHERE "status" = 'redo';--> statement-breakpoint
UPDATE "approval_packages" SET "status" = 'regenerate' WHERE "status" = 'redo';--> statement-breakpoint
ALTER TABLE "approval_packages" ADD COLUMN "decided_via" text;--> statement-breakpoint
ALTER TABLE "approval_packages" ADD COLUMN "expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "approval_packages" ADD COLUMN "preview_media_id" uuid;--> statement-breakpoint
ALTER TABLE "approval_packages" ADD COLUMN "snapshot" jsonb;--> statement-breakpoint
ALTER TABLE "approval_packages" ADD COLUMN "sent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "approval_packages" ADD COLUMN "send_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "approval_packages" ADD COLUMN "next_send_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "approval_packages" ADD COLUMN "send_error" text;--> statement-breakpoint
ALTER TABLE "approval_packages" ADD COLUMN "tg_chat_id" bigint;--> statement-breakpoint
ALTER TABLE "approval_packages" ADD COLUMN "tg_video_message_id" integer;--> statement-breakpoint
ALTER TABLE "approval_packages" ADD COLUMN "tg_control_message_id" integer;--> statement-breakpoint
ALTER TABLE "approval_packages" ADD CONSTRAINT "approval_packages_preview_media_id_media_id_fk" FOREIGN KEY ("preview_media_id") REFERENCES "public"."media"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "approval_packages_pending_idx" ON "approval_packages" USING btree ("status","expires_at");--> statement-breakpoint
ALTER TABLE "approval_items" ADD CONSTRAINT "approval_items_status_ck" CHECK ("approval_items"."status" in ('pending', 'approved', 'rejected', 'expired', 'regenerate'));--> statement-breakpoint
ALTER TABLE "approval_packages" ADD CONSTRAINT "approval_packages_status_ck" CHECK ("approval_packages"."status" in ('pending', 'approved', 'rejected', 'expired', 'regenerate'));