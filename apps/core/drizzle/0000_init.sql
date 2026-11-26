CREATE TABLE "approval_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"package_id" uuid NOT NULL,
	"creative_id" uuid,
	"caption_id" uuid,
	"listing_id" uuid,
	"status" text DEFAULT 'pending' NOT NULL,
	"comment" text,
	CONSTRAINT "approval_items_status_ck" CHECK ("approval_items"."status" in ('pending', 'approved', 'rejected', 'redo'))
);
--> statement-breakpoint
CREATE TABLE "approval_packages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"version" integer NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"comment" text,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "approval_packages_status_ck" CHECK ("approval_packages"."status" in ('pending', 'approved', 'rejected', 'redo')),
	CONSTRAINT "approval_packages_version_ck" CHECK ("approval_packages"."version" >= 1)
);
--> statement-breakpoint
CREATE TABLE "budget_months" (
	"month" date PRIMARY KEY NOT NULL,
	"cap_cents" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "budget_months_first_day_ck" CHECK (extract(day from "budget_months"."month") = 1),
	CONSTRAINT "budget_months_cap_ck" CHECK ("budget_months"."cap_cents" >= 0)
);
--> statement-breakpoint
CREATE TABLE "captions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"network" text NOT NULL,
	"text" text NOT NULL,
	"hashtags" text[] DEFAULT '{}'::text[] NOT NULL,
	"has_publi" boolean DEFAULT false NOT NULL,
	"ai_label" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "captions_network_ck" CHECK ("captions"."network" in ('instagram', 'youtube', 'tiktok', 'whatsapp'))
);
--> statement-breakpoint
CREATE TABLE "clicks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"listing_id" uuid NOT NULL,
	"clicked_at" timestamp with time zone NOT NULL,
	"external_id" text
);
--> statement-breakpoint
CREATE TABLE "conversations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"network" text NOT NULL,
	"external_user" text NOT NULL,
	"inbound" text NOT NULL,
	"outbound" text,
	"intent" text,
	"links_sent" text[] DEFAULT '{}'::text[] NOT NULL,
	"product_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conversations_network_ck" CHECK ("conversations"."network" in ('instagram', 'youtube', 'tiktok', 'whatsapp'))
);
--> statement-breakpoint
CREATE TABLE "creatives" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"platform" text,
	"media_id" uuid,
	"price_snapshot_cents" bigint,
	"status" text DEFAULT 'pending' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "creatives_kind_ck" CHECK ("creatives"."kind" in ('photo', 'v1', 'v2', 'v3')),
	CONSTRAINT "creatives_status_ck" CHECK ("creatives"."status" in ('pending', 'rendering', 'ready', 'failed', 'discarded')),
	CONSTRAINT "creatives_platform_ck" CHECK ("creatives"."platform" is null or ("creatives"."kind" = 'v2' and "creatives"."platform" in ('shopee', 'ml', 'tiktok')))
);
--> statement-breakpoint
CREATE TABLE "esteira_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"platform" text NOT NULL,
	"name" text NOT NULL,
	"key_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "esteira_keys_platform_ck" CHECK ("esteira_keys"."platform" in ('shopee', 'ml', 'tiktok')),
	CONSTRAINT "esteira_keys_hash_ck" CHECK ("esteira_keys"."key_hash" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "feature_flags" (
	"key" text PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "listings" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"platform" text NOT NULL,
	"source_url" text,
	"affiliate_url" text NOT NULL,
	"link_source" text NOT NULL,
	"price_cents" bigint,
	"original_price_cents" bigint,
	"price_checked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "listings_platform_ck" CHECK ("listings"."platform" in ('shopee', 'ml', 'tiktok')),
	CONSTRAINT "listings_link_source_ck" CHECK ("listings"."link_source" in ('generated', 'manual')),
	CONSTRAINT "listings_affiliate_https_ck" CHECK ("listings"."affiliate_url" like 'https://%'),
	CONSTRAINT "listings_price_ck" CHECK ("listings"."price_cents" is null or "listings"."price_cents" >= 0),
	CONSTRAINT "listings_original_price_ck" CHECK ("listings"."original_price_cents" is null or ("listings"."price_cents" is not null and "listings"."original_price_cents" >= "listings"."price_cents"))
);
--> statement-breakpoint
CREATE TABLE "media" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"path" text NOT NULL,
	"sha256" text NOT NULL,
	"source_url" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "media_kind_ck" CHECK ("media"."kind" in ('photo', 'audio', 'video', 'thumbnail', 'preview')),
	CONSTRAINT "media_sha256_ck" CHECK ("media"."sha256" ~ '^[0-9a-f]{64}$')
);
--> statement-breakpoint
CREATE TABLE "metrics" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"publication_id" uuid NOT NULL,
	"collected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"views" bigint,
	"likes" bigint,
	"comments" bigint,
	"raw" jsonb
);
--> statement-breakpoint
CREATE TABLE "price_checks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"listing_id" uuid NOT NULL,
	"price_cents" bigint NOT NULL,
	"original_price_cents" bigint,
	"checked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "price_checks_price_ck" CHECK ("price_checks"."price_cents" >= 0)
);
--> statement-breakpoint
CREATE TABLE "products" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"vitrine_number" integer GENERATED ALWAYS AS IDENTITY (sequence name "products_vitrine_number_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 2147483647 START WITH 1 CACHE 1),
	"title" text NOT NULL,
	"normalized_title" text NOT NULL,
	"category" text NOT NULL,
	"research_reason" text NOT NULL,
	"status" text DEFAULT 'researched' NOT NULL,
	"last_worked_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "products_status_ck" CHECK ("products"."status" in ('researched', 'linked', 'extracted', 'creatives', 'approval', 'scheduled', 'published', 'archived')),
	CONSTRAINT "products_title_ck" CHECK ("products"."normalized_title" <> '')
);
--> statement-breakpoint
CREATE TABLE "publications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"schedule_item_id" uuid NOT NULL,
	"network" text NOT NULL,
	"external_id" text,
	"published_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "publications_network_ck" CHECK ("publications"."network" in ('instagram', 'youtube', 'tiktok', 'whatsapp'))
);
--> statement-breakpoint
CREATE TABLE "revenue_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"platform" text NOT NULL,
	"month" date NOT NULL,
	"amount_cents" bigint NOT NULL,
	"status" text NOT NULL,
	"source" text NOT NULL,
	"external_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "revenue_entries_platform_ck" CHECK ("revenue_entries"."platform" in ('shopee', 'ml', 'tiktok')),
	CONSTRAINT "revenue_entries_status_ck" CHECK ("revenue_entries"."status" in ('pending', 'confirmed', 'reversed')),
	CONSTRAINT "revenue_entries_source_ck" CHECK ("revenue_entries"."source" in ('api', 'manual')),
	CONSTRAINT "revenue_entries_amount_ck" CHECK ("revenue_entries"."amount_cents" >= 0)
);
--> statement-breakpoint
CREATE TABLE "schedule_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"package_id" uuid NOT NULL,
	"network" text NOT NULL,
	"platform" text,
	"scheduled_at" timestamp with time zone NOT NULL,
	"mode" text NOT NULL,
	"status" text DEFAULT 'scheduled' NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "schedule_items_network_ck" CHECK ("schedule_items"."network" in ('instagram', 'youtube', 'tiktok', 'whatsapp')),
	CONSTRAINT "schedule_items_platform_ck" CHECK ("schedule_items"."platform" is null or "schedule_items"."platform" in ('shopee', 'ml', 'tiktok')),
	CONSTRAINT "schedule_items_mode_ck" CHECK ("schedule_items"."mode" in ('auto', 'semi')),
	CONSTRAINT "schedule_items_status_ck" CHECK ("schedule_items"."status" in ('scheduled', 'paused', 'publishing', 'published', 'failed', 'cancelled'))
);
--> statement-breakpoint
CREATE TABLE "spend_ledger" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"month" date NOT NULL,
	"provider" text NOT NULL,
	"feature" text NOT NULL,
	"amount_cents" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "spend_ledger_amount_ck" CHECK ("spend_ledger"."amount_cents" >= 0)
);
--> statement-breakpoint
ALTER TABLE "approval_items" ADD CONSTRAINT "approval_items_package_id_approval_packages_id_fk" FOREIGN KEY ("package_id") REFERENCES "public"."approval_packages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_items" ADD CONSTRAINT "approval_items_creative_id_creatives_id_fk" FOREIGN KEY ("creative_id") REFERENCES "public"."creatives"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_items" ADD CONSTRAINT "approval_items_caption_id_captions_id_fk" FOREIGN KEY ("caption_id") REFERENCES "public"."captions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_items" ADD CONSTRAINT "approval_items_listing_id_listings_id_fk" FOREIGN KEY ("listing_id") REFERENCES "public"."listings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_packages" ADD CONSTRAINT "approval_packages_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "captions" ADD CONSTRAINT "captions_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clicks" ADD CONSTRAINT "clicks_listing_id_listings_id_fk" FOREIGN KEY ("listing_id") REFERENCES "public"."listings"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creatives" ADD CONSTRAINT "creatives_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creatives" ADD CONSTRAINT "creatives_media_id_media_id_fk" FOREIGN KEY ("media_id") REFERENCES "public"."media"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "listings" ADD CONSTRAINT "listings_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "media" ADD CONSTRAINT "media_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "metrics" ADD CONSTRAINT "metrics_publication_id_publications_id_fk" FOREIGN KEY ("publication_id") REFERENCES "public"."publications"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "price_checks" ADD CONSTRAINT "price_checks_listing_id_listings_id_fk" FOREIGN KEY ("listing_id") REFERENCES "public"."listings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "publications" ADD CONSTRAINT "publications_schedule_item_id_schedule_items_id_fk" FOREIGN KEY ("schedule_item_id") REFERENCES "public"."schedule_items"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "revenue_entries" ADD CONSTRAINT "revenue_entries_month_budget_months_month_fk" FOREIGN KEY ("month") REFERENCES "public"."budget_months"("month") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_items" ADD CONSTRAINT "schedule_items_package_id_approval_packages_id_fk" FOREIGN KEY ("package_id") REFERENCES "public"."approval_packages"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "spend_ledger" ADD CONSTRAINT "spend_ledger_month_budget_months_month_fk" FOREIGN KEY ("month") REFERENCES "public"."budget_months"("month") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "approval_items_package_idx" ON "approval_items" USING btree ("package_id");--> statement-breakpoint
CREATE UNIQUE INDEX "approval_packages_product_version_uq" ON "approval_packages" USING btree ("product_id","version");--> statement-breakpoint
CREATE INDEX "captions_product_idx" ON "captions" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "clicks_listing_idx" ON "clicks" USING btree ("listing_id","clicked_at");--> statement-breakpoint
CREATE UNIQUE INDEX "clicks_external_uq" ON "clicks" USING btree ("external_id");--> statement-breakpoint
CREATE INDEX "conversations_user_idx" ON "conversations" USING btree ("network","external_user","created_at");--> statement-breakpoint
CREATE INDEX "creatives_product_idx" ON "creatives" USING btree ("product_id");--> statement-breakpoint
CREATE UNIQUE INDEX "esteira_keys_hash_uq" ON "esteira_keys" USING btree ("key_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "listings_product_platform_uq" ON "listings" USING btree ("product_id","platform");--> statement-breakpoint
CREATE INDEX "listings_platform_idx" ON "listings" USING btree ("platform");--> statement-breakpoint
CREATE INDEX "media_product_idx" ON "media" USING btree ("product_id");--> statement-breakpoint
CREATE INDEX "metrics_publication_idx" ON "metrics" USING btree ("publication_id","collected_at");--> statement-breakpoint
CREATE INDEX "price_checks_listing_idx" ON "price_checks" USING btree ("listing_id","checked_at");--> statement-breakpoint
CREATE UNIQUE INDEX "products_vitrine_number_uq" ON "products" USING btree ("vitrine_number");--> statement-breakpoint
CREATE INDEX "products_normalized_title_idx" ON "products" USING btree ("normalized_title","last_worked_at");--> statement-breakpoint
CREATE UNIQUE INDEX "publications_schedule_item_uq" ON "publications" USING btree ("schedule_item_id");--> statement-breakpoint
CREATE INDEX "revenue_entries_month_idx" ON "revenue_entries" USING btree ("month");--> statement-breakpoint
CREATE UNIQUE INDEX "revenue_entries_external_uq" ON "revenue_entries" USING btree ("platform","external_id");--> statement-breakpoint
CREATE INDEX "schedule_items_due_idx" ON "schedule_items" USING btree ("status","scheduled_at");--> statement-breakpoint
CREATE INDEX "spend_ledger_month_idx" ON "spend_ledger" USING btree ("month");