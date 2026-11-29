CREATE TABLE "agent_candidates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"day" text NOT NULL,
	"item_id" text NOT NULL,
	"shop_id" text NOT NULL,
	"title" text NOT NULL,
	"aba" text NOT NULL,
	"sales" integer,
	"price_cents" integer,
	"status" text DEFAULT 'proposed' NOT NULL,
	"skip_reason" text,
	"product_id" uuid,
	"opening" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "agent_candidates_status_ck" CHECK ("agent_candidates"."status" in ('proposed', 'selected', 'preparing', 'packaged', 'skipped', 'failed'))
);
--> statement-breakpoint
CREATE TABLE "agent_openings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"day" text NOT NULL,
	"product_id" uuid NOT NULL,
	"text" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "agent_wakes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"day" text NOT NULL,
	"agent" text NOT NULL,
	"model" text NOT NULL,
	"requests" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "feature_flags" DROP CONSTRAINT "feature_flags_key_ck";--> statement-breakpoint
ALTER TABLE "approval_packages" ADD COLUMN "auto_approved" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "approval_packages" ADD COLUMN "auto_notified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "agent_candidates" ADD CONSTRAINT "agent_candidates_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_openings" ADD CONSTRAINT "agent_openings_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "agent_candidates_item_uq" ON "agent_candidates" USING btree ("item_id");--> statement-breakpoint
CREATE INDEX "agent_candidates_day_idx" ON "agent_candidates" USING btree ("day","status");--> statement-breakpoint
CREATE INDEX "agent_openings_day_idx" ON "agent_openings" USING btree ("day");--> statement-breakpoint
CREATE INDEX "agent_openings_product_idx" ON "agent_openings" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "agent_wakes_day_idx" ON "agent_wakes" USING btree ("day","agent");--> statement-breakpoint
ALTER TABLE "feature_flags" ADD CONSTRAINT "feature_flags_key_ck" CHECK ("feature_flags"."key" in ('zero_mode', 'v1', 'v3', 'openseo', 'tiktok_shop', 'esteira_ml', 'aprovacao_automatica'));
--> statement-breakpoint
INSERT INTO "feature_flags" ("key", "enabled") VALUES ('aprovacao_automatica', false) ON CONFLICT ("key") DO NOTHING;
