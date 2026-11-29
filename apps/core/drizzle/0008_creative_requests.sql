CREATE TABLE "creative_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"product_id" uuid NOT NULL,
	"source_package_id" uuid NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "creative_requests_status_ck" CHECK ("creative_requests"."status" in ('open', 'done', 'cancelled'))
);
--> statement-breakpoint
ALTER TABLE "creative_requests" ADD CONSTRAINT "creative_requests_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "creative_requests" ADD CONSTRAINT "creative_requests_source_package_id_approval_packages_id_fk" FOREIGN KEY ("source_package_id") REFERENCES "public"."approval_packages"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "creative_requests_source_package_uq" ON "creative_requests" USING btree ("source_package_id");--> statement-breakpoint
CREATE INDEX "creative_requests_status_idx" ON "creative_requests" USING btree ("status","created_at");