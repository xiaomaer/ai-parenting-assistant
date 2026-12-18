CREATE TABLE "kb_chunks" (
	"id" text PRIMARY KEY NOT NULL,
	"source_id" text NOT NULL,
	"ordinal" integer NOT NULL,
	"parser" integer NOT NULL,
	"passage" jsonb NOT NULL,
	"embedding" vector,
	"profile" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "kb_chunks_source_id_parser_ordinal_unique" UNIQUE("source_id","parser","ordinal")
);
--> statement-breakpoint
CREATE TABLE "kb_features" (
	"id" text PRIMARY KEY NOT NULL,
	"chunk_id" text,
	"method" text NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"draft_id" text,
	"live_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "kb_sources" (
	"id" text PRIMARY KEY NOT NULL,
	"account" text NOT NULL,
	"request_key" text NOT NULL,
	"identity" text NOT NULL,
	"metadata" jsonb NOT NULL,
	"provider" text NOT NULL,
	"snapshot" text,
	"hash" text,
	"parser" integer DEFAULT 1 NOT NULL,
	"revision" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'processing' NOT NULL,
	"stage" text DEFAULT 'queued' NOT NULL,
	"completed" integer DEFAULT 0 NOT NULL,
	"total" integer DEFAULT 0 NOT NULL,
	"count" integer DEFAULT 0 NOT NULL,
	"error" text,
	"token" text,
	"lease" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "kb_sources_identity_unique" UNIQUE("identity"),
	CONSTRAINT "kb_sources_account_request_key_unique" UNIQUE("account","request_key")
);
--> statement-breakpoint
CREATE TABLE "kb_feature_versions" (
	"id" text PRIMARY KEY NOT NULL,
	"feature_id" text NOT NULL,
	"number" integer NOT NULL,
	"fields" jsonb NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"request_key" text,
	"account" text,
	"provider" text,
	"published_at" timestamp with time zone,
	"embedding" vector,
	"profile" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "kb_feature_versions_request_key_unique" UNIQUE("request_key"),
	CONSTRAINT "kb_feature_versions_feature_id_id_unique" UNIQUE("feature_id","id"),
	CONSTRAINT "kb_feature_versions_feature_id_number_unique" UNIQUE("feature_id","number")
);
--> statement-breakpoint
ALTER TABLE "kb_chunks" ADD CONSTRAINT "kb_chunks_source_id_kb_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."kb_sources"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kb_features" ADD CONSTRAINT "kb_features_chunk_id_kb_chunks_id_fk" FOREIGN KEY ("chunk_id") REFERENCES "public"."kb_chunks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kb_features" ADD CONSTRAINT "kb_live_version" FOREIGN KEY ("id","live_id") REFERENCES "public"."kb_feature_versions"("feature_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kb_features" ADD CONSTRAINT "kb_draft_version" FOREIGN KEY ("id","draft_id") REFERENCES "public"."kb_feature_versions"("feature_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kb_feature_versions" ADD CONSTRAINT "kb_feature_versions_feature_id_kb_features_id_fk" FOREIGN KEY ("feature_id") REFERENCES "public"."kb_features"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "kb_origin" ON "kb_features" USING btree ("chunk_id");--> statement-breakpoint
CREATE INDEX "kb_queue" ON "kb_sources" USING btree ("status","created_at");