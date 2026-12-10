CREATE TABLE "knowledge_chunks" (
	"id" text PRIMARY KEY NOT NULL,
	"source_id" text NOT NULL,
	"source_version" text NOT NULL,
	"source_hash" text NOT NULL,
	"min_months" integer NOT NULL,
	"max_months" integer NOT NULL,
	"chunk" jsonb NOT NULL,
	CONSTRAINT "knowledge_chunks_age" CHECK ("knowledge_chunks"."min_months" >= 0 AND "knowledge_chunks"."max_months" <= 72 AND "knowledge_chunks"."min_months" <= "knowledge_chunks"."max_months")
);
--> statement-breakpoint
ALTER TABLE "knowledge_chunks" ADD CONSTRAINT "knowledge_chunks_source_id_source_version_knowledge_document_versions_source_id_version_fk" FOREIGN KEY ("source_id","source_version") REFERENCES "public"."knowledge_document_versions"("source_id","version") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "knowledge_chunks_source_idx" ON "knowledge_chunks" USING btree ("source_id","source_version","source_hash");