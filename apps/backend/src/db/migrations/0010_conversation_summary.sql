CREATE TABLE "conversation_summaries" (
	"conversation_id" text NOT NULL,
	"owner_id" text NOT NULL,
	"mode" text NOT NULL,
	"conversation_version" integer NOT NULL,
	"history_start_at" timestamp with time zone NOT NULL,
	"summary_revision" integer NOT NULL,
	"format_version" text NOT NULL,
	"items" jsonb NOT NULL,
	"covered_through_at" timestamp with time zone NOT NULL,
	"covered_through_id" text NOT NULL,
	"created_by_run_id" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "conversation_summaries_conversation_id_mode_pk" PRIMARY KEY("conversation_id","mode"),
	CONSTRAINT "conversation_summaries_mode_check" CHECK ("conversation_summaries"."mode" in ('fixture', 'google')),
	CONSTRAINT "conversation_summaries_items_check" CHECK (jsonb_typeof("conversation_summaries"."items") = 'array' and jsonb_array_length("conversation_summaries"."items") between 1 and 8)
);
--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "summary_revision" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "conversation_summaries" ADD CONSTRAINT "conversation_summaries_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_summaries" ADD CONSTRAINT "conversation_summaries_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_summaries" ADD CONSTRAINT "conversation_summaries_covered_through_id_runs_id_fk" FOREIGN KEY ("covered_through_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_summaries" ADD CONSTRAINT "conversation_summaries_created_by_run_id_runs_id_fk" FOREIGN KEY ("created_by_run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "conversation_summaries_owner_idx" ON "conversation_summaries" USING btree ("owner_id");