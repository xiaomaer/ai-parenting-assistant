CREATE TABLE "run_knowledge" (
	"run_id" text PRIMARY KEY NOT NULL,
	"snapshot" jsonb,
	"invalidated_at" timestamp with time zone,
	"reason" text
);
--> statement-breakpoint
ALTER TABLE "run_knowledge" ADD CONSTRAINT "run_knowledge_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;