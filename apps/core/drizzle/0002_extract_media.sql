ALTER TABLE "listings" ADD COLUMN "title" text;--> statement-breakpoint
ALTER TABLE "listings" ADD COLUMN "normalized_title" text;--> statement-breakpoint
ALTER TABLE "listings" ADD COLUMN "description" text;--> statement-breakpoint
ALTER TABLE "listings" ADD COLUMN "rating" numeric(3, 2);--> statement-breakpoint
ALTER TABLE "listings" ADD COLUMN "sales_count" integer;--> statement-breakpoint
ALTER TABLE "listings" ADD COLUMN "fuco_category" text;--> statement-breakpoint
ALTER TABLE "listings" ADD COLUMN "extracted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "media" ADD COLUMN "origin" text;--> statement-breakpoint
ALTER TABLE "media" ADD COLUMN "license" text;--> statement-breakpoint
ALTER TABLE "media" ADD COLUMN "mime_type" text;--> statement-breakpoint
ALTER TABLE "media" ADD COLUMN "size_bytes" integer;--> statement-breakpoint
CREATE UNIQUE INDEX "media_product_sha_uq" ON "media" USING btree ("product_id","sha256") WHERE "media"."deleted_at" is null;--> statement-breakpoint
ALTER TABLE "listings" ADD CONSTRAINT "listings_rating_ck" CHECK ("listings"."rating" is null or ("listings"."rating" >= 0 and "listings"."rating" <= 5));--> statement-breakpoint
ALTER TABLE "listings" ADD CONSTRAINT "listings_sales_ck" CHECK ("listings"."sales_count" is null or "listings"."sales_count" >= 0);--> statement-breakpoint
ALTER TABLE "media" ADD CONSTRAINT "media_origin_ck" CHECK ("media"."origin" is null or "media"."origin" in ('shopee_api', 'generated'));--> statement-breakpoint
ALTER TABLE "media" ADD CONSTRAINT "media_size_ck" CHECK ("media"."size_bytes" is null or "media"."size_bytes" > 0);