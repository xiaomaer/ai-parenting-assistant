CREATE TABLE "knowledge_jobs" (
	"id" text PRIMARY KEY NOT NULL,
	"source_id" text NOT NULL,
	"source_hash" text NOT NULL,
	"profile_key" text NOT NULL,
	"account_id" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"stage" text DEFAULT 'queued' NOT NULL,
	"completed" integer DEFAULT 0 NOT NULL,
	"total" integer DEFAULT 0 NOT NULL,
	"token" text,
	"lease_until" timestamp with time zone,
	"error_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "knowledge_jobs_status" CHECK ("knowledge_jobs"."status" IN ('queued','running','completed','failed','cancelled','interrupted'))
);
--> statement-breakpoint
CREATE TABLE "knowledge_operations" (
	"id" text PRIMARY KEY NOT NULL,
	"account_id" text NOT NULL,
	"source_id" text NOT NULL,
	"action" text NOT NULL,
	"reason" text,
	"request_id" text NOT NULL,
	"before_revision" integer,
	"after_revision" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "knowledge_jobs_pending_identity" ON "knowledge_jobs" USING btree ("source_id","source_hash","profile_key") WHERE "knowledge_jobs"."status" IN ('queued','running');--> statement-breakpoint
CREATE INDEX "knowledge_jobs_queue" ON "knowledge_jobs" USING btree ("status","created_at");