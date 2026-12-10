CREATE TABLE "knowledge_document_versions" (
	"source_id" text NOT NULL,
	"version" text NOT NULL,
	"hash" text NOT NULL,
	"metadata" jsonb NOT NULL,
	"original_text" text,
	"chinese_text" text,
	"purged_at" timestamp with time zone,
	"imported_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "knowledge_document_versions_source_id_version_pk" PRIMARY KEY("source_id","version")
);
--> statement-breakpoint
CREATE TABLE "knowledge_documents" (
	"source_id" text PRIMARY KEY NOT NULL,
	"current_version" text,
	"status" text NOT NULL,
	"revision" integer NOT NULL,
	"withdrawal_reason" text,
	"withdrawn_at" timestamp with time zone,
	CONSTRAINT "knowledge_document_state" CHECK (("knowledge_documents"."status" = 'active' AND "knowledge_documents"."current_version" IS NOT NULL AND "knowledge_documents"."withdrawn_at" IS NULL AND "knowledge_documents"."withdrawal_reason" IS NULL) OR ("knowledge_documents"."status" = 'withdrawn' AND "knowledge_documents"."current_version" IS NULL AND "knowledge_documents"."withdrawn_at" IS NOT NULL AND "knowledge_documents"."withdrawal_reason" IS NOT NULL)),
	CONSTRAINT "knowledge_document_revision" CHECK ("knowledge_documents"."revision" >= 0)
);
--> statement-breakpoint
ALTER TABLE "knowledge_document_versions" ADD CONSTRAINT "knowledge_document_versions_source_id_knowledge_documents_source_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."knowledge_documents"("source_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_documents" ADD CONSTRAINT "knowledge_documents_source_id_current_version_knowledge_document_versions_source_id_version_fk" FOREIGN KEY ("source_id","current_version") REFERENCES "public"."knowledge_document_versions"("source_id","version") ON DELETE no action ON UPDATE no action;