CREATE TABLE "knowledge_chunk_vectors" (
	"profile_key" text NOT NULL,
	"chunk_id" text NOT NULL,
	"source_id" text NOT NULL,
	"source_version" text NOT NULL,
	"source_hash" text NOT NULL,
	"dimensions" integer NOT NULL,
	"embedding" vector NOT NULL,
	CONSTRAINT "knowledge_chunk_vectors_profile_key_chunk_id_pk" PRIMARY KEY("profile_key","chunk_id"),
	CONSTRAINT "knowledge_chunk_vector_dimensions" CHECK (vector_dims("knowledge_chunk_vectors"."embedding") = "knowledge_chunk_vectors"."dimensions"),
	CONSTRAINT "knowledge_chunk_vector_nonzero" CHECK (vector_norm("knowledge_chunk_vectors"."embedding") > 0)
);
--> statement-breakpoint
CREATE TABLE "knowledge_vector_profiles" (
	"key" text PRIMARY KEY NOT NULL,
	"dimensions" integer NOT NULL,
	"profile" jsonb NOT NULL,
	CONSTRAINT "knowledge_vector_profiles_key_dimensions" UNIQUE("key","dimensions"),
	CONSTRAINT "knowledge_vector_profiles_dimensions" CHECK ("knowledge_vector_profiles"."dimensions" BETWEEN 1 AND 4096)
);
--> statement-breakpoint
ALTER TABLE "knowledge_chunk_vectors" ADD CONSTRAINT "knowledge_chunk_vectors_profile_key_dimensions_knowledge_vector_profiles_key_dimensions_fk" FOREIGN KEY ("profile_key","dimensions") REFERENCES "public"."knowledge_vector_profiles"("key","dimensions") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "knowledge_chunk_vectors" ADD CONSTRAINT "knowledge_chunk_vectors_source_id_source_version_knowledge_document_versions_source_id_version_fk" FOREIGN KEY ("source_id","source_version") REFERENCES "public"."knowledge_document_versions"("source_id","version") ON DELETE cascade ON UPDATE no action;