ALTER TABLE "runs" ADD COLUMN "memory_context" jsonb;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "memory_history_excluded" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "runs_memory_context_idx" ON "runs" USING btree (("memory_context"->>'memoryId')) WHERE "runs"."memory_context" is not null;