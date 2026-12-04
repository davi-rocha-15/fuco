ALTER TABLE "creative_requests" DROP CONSTRAINT "creative_requests_status_ck";--> statement-breakpoint
ALTER TABLE "creative_requests" ADD COLUMN "attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "creative_requests" ADD COLUMN "last_error" text;--> statement-breakpoint
ALTER TABLE "creative_requests" ADD CONSTRAINT "creative_requests_status_ck" CHECK ("creative_requests"."status" in ('open', 'done', 'cancelled', 'failed'));