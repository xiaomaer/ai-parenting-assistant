ALTER TABLE "conversations" ADD CONSTRAINT "conversations_id_owner" UNIQUE("id","owner_id");--> statement-breakpoint
ALTER TABLE "profiles" ADD CONSTRAINT "profiles_id_owner" UNIQUE("id","owner_id");--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_source_owner_conversation" UNIQUE("id","owner_id","conversation_id");--> statement-breakpoint
CREATE TABLE "action_operations" (
	"owner_id" text NOT NULL,
	"operation_id" text NOT NULL,
	"kind" text NOT NULL,
	"target_id" text NOT NULL,
	"request_hash" text NOT NULL,
	"applied_version" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "action_operations_owner_id_operation_id_pk" PRIMARY KEY("owner_id","operation_id")
);
--> statement-breakpoint
CREATE TABLE "actions" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"child_id" text,
	"conversation_id" text NOT NULL,
	"source_run_id" text NOT NULL,
	"source" jsonb NOT NULL,
	"subject_name" text NOT NULL,
	"age" jsonb,
	"source_created_at" timestamp with time zone NOT NULL,
	"title" text NOT NULL,
	"steps" text NOT NULL,
	"conditions" text NOT NULL,
	"feedback" jsonb DEFAULT '{"attempt":null,"helpfulness":null,"reason":""}'::jsonb NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "actions_id_owner" UNIQUE("id","owner_id"),
	CONSTRAINT "actions_version_positive" CHECK ("actions"."version" > 0),
	CONSTRAINT "actions_text_bounds" CHECK (length("actions"."title") between 1 and 120 and length("actions"."steps") between 1 and 10000 and length("actions"."conditions") <= 2000),
	CONSTRAINT "actions_feedback_values" CHECK (jsonb_typeof("actions"."feedback") = 'object' and ("actions"."feedback"->>'attempt' is null or "actions"."feedback"->>'attempt' in ('not_tried','tried','unsuitable')) and ("actions"."feedback"->>'helpfulness' is null or "actions"."feedback"->>'helpfulness' in ('helpful','unhelpful','uncertain')) and length("actions"."feedback"->>'reason') <= 1000)
);
--> statement-breakpoint
CREATE TABLE "conversation_backgrounds" (
	"conversation_id" text NOT NULL,
	"owner_id" text NOT NULL,
	"version" integer NOT NULL,
	"subject_name" text NOT NULL,
	"age" jsonb,
	"started_at" timestamp with time zone NOT NULL,
	CONSTRAINT "conversation_backgrounds_conversation_id_version_pk" PRIMARY KEY("conversation_id","version")
);
--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "action_context" jsonb;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "action_payload" text;--> statement-breakpoint
ALTER TABLE "action_operations" ADD CONSTRAINT "action_operations_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "actions" ADD CONSTRAINT "actions_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "actions" ADD CONSTRAINT "actions_source_run_id_owner_id_conversation_id_runs_id_owner_id_conversation_id_fk" FOREIGN KEY ("source_run_id","owner_id","conversation_id") REFERENCES "public"."runs"("id","owner_id","conversation_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "actions" ADD CONSTRAINT "actions_child_id_owner_id_profiles_id_owner_id_fk" FOREIGN KEY ("child_id","owner_id") REFERENCES "public"."profiles"("id","owner_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversation_backgrounds" ADD CONSTRAINT "conversation_backgrounds_conversation_id_owner_id_conversations_id_owner_id_fk" FOREIGN KEY ("conversation_id","owner_id") REFERENCES "public"."conversations"("id","owner_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "actions_owner_updated_idx" ON "actions" USING btree ("owner_id","updated_at","id");--> statement-breakpoint
CREATE INDEX "actions_source_run_idx" ON "actions" USING btree ("source_run_id");--> statement-breakpoint
CREATE INDEX "runs_action_context_idx" ON "runs" USING btree (("action_context"->>'actionId'));
--> statement-breakpoint
INSERT INTO conversation_backgrounds (conversation_id, owner_id, version, subject_name, age, started_at)
SELECT id, owner_id, 1, subject_name, age, created_at FROM conversations;
