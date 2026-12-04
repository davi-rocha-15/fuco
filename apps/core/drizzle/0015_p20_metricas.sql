CREATE TABLE "account_metrics" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"source" text NOT NULL,
	"day" date NOT NULL,
	"values" jsonb NOT NULL,
	"raw" jsonb,
	"collected_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "account_metrics_source_ck" CHECK ("account_metrics"."source" in ('instagram', 'youtube', 'tiktok'))
);
--> statement-breakpoint
CREATE TABLE "alerts" (
	"dedupe_key" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"message" text NOT NULL,
	"sent_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "conversions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"platform" text NOT NULL,
	"external_id" text NOT NULL,
	"status" text NOT NULL,
	"purchased_at" timestamp with time zone NOT NULL,
	"completed_at" timestamp with time zone,
	"net_cents" bigint NOT NULL,
	"confirmed_cents" bigint DEFAULT 0 NOT NULL,
	"reversed_cents" bigint DEFAULT 0 NOT NULL,
	"utm_content" text,
	"item_ids" text[] DEFAULT '{}'::text[] NOT NULL,
	"publication_id" uuid,
	"listing_id" uuid,
	"raw" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conversions_platform_ck" CHECK ("conversions"."platform" in ('shopee', 'ml', 'tiktok')),
	CONSTRAINT "conversions_status_ck" CHECK ("conversions"."status" in ('pending', 'confirmed', 'cancelled')),
	CONSTRAINT "conversions_cents_ck" CHECK ("conversions"."net_cents" >= 0 and "conversions"."confirmed_cents" >= 0 and "conversions"."reversed_cents" >= 0)
);
--> statement-breakpoint
ALTER TABLE "metrics" ADD COLUMN "kind" text;--> statement-breakpoint
ALTER TABLE "metrics" ADD COLUMN "source" text DEFAULT 'instagram' NOT NULL;--> statement-breakpoint
ALTER TABLE "metrics" ADD COLUMN "status" text DEFAULT 'ok' NOT NULL;--> statement-breakpoint
ALTER TABLE "metrics" ADD COLUMN "slot_h" real;--> statement-breakpoint
ALTER TABLE "metrics" ADD COLUMN "values" jsonb;--> statement-breakpoint
ALTER TABLE "conversions" ADD CONSTRAINT "conversions_publication_id_publications_id_fk" FOREIGN KEY ("publication_id") REFERENCES "public"."publications"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversions" ADD CONSTRAINT "conversions_listing_id_listings_id_fk" FOREIGN KEY ("listing_id") REFERENCES "public"."listings"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "account_metrics_source_day_uq" ON "account_metrics" USING btree ("source","day");--> statement-breakpoint
CREATE UNIQUE INDEX "conversions_external_uq" ON "conversions" USING btree ("platform","external_id");--> statement-breakpoint
CREATE INDEX "conversions_purchased_idx" ON "conversions" USING btree ("purchased_at");--> statement-breakpoint
CREATE INDEX "conversions_publication_idx" ON "conversions" USING btree ("publication_id");--> statement-breakpoint
ALTER TABLE "metrics" ADD CONSTRAINT "metrics_kind_ck" CHECK ("metrics"."kind" is null or "metrics"."kind" in ('reel', 'story', 'carrossel', 'short'));--> statement-breakpoint
ALTER TABLE "metrics" ADD CONSTRAINT "metrics_source_ck" CHECK ("metrics"."source" in ('instagram', 'youtube', 'tiktok'));--> statement-breakpoint
ALTER TABLE "metrics" ADD CONSTRAINT "metrics_status_ck" CHECK ("metrics"."status" in ('ok', 'perdida', 'erro'));