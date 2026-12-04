CREATE TABLE "ml_links" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"source_url" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"reason" text,
	"listing_id" uuid,
	"attempts" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ml_links_status_ck" CHECK ("ml_links"."status" in ('pending', 'generated', 'manual_pending', 'manual', 'cancelled')),
	CONSTRAINT "ml_links_reason_ck" CHECK ("ml_links"."reason" is null or "ml_links"."reason" in ('session_expired', 'captcha', 'layout_changed', 'timeout')),
	CONSTRAINT "ml_links_source_https_ck" CHECK ("ml_links"."source_url" like 'https://%')
);
--> statement-breakpoint
ALTER TABLE "ml_links" ADD CONSTRAINT "ml_links_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ml_links" ADD CONSTRAINT "ml_links_listing_id_listings_id_fk" FOREIGN KEY ("listing_id") REFERENCES "public"."listings"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "ml_links_product_open_uq" ON "ml_links" USING btree ("product_id") WHERE "ml_links"."status" in ('pending', 'manual_pending');--> statement-breakpoint
CREATE INDEX "ml_links_status_idx" ON "ml_links" USING btree ("status","created_at");