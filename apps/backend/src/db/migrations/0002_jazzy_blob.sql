CREATE TABLE "model_quota_buckets" (
	"id" text PRIMARY KEY NOT NULL,
	"project" text NOT NULL,
	"model" text NOT NULL,
	"dimension" text NOT NULL,
	"window" text NOT NULL,
	"reserved" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "runs" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"conversation_id" text NOT NULL,
	"origin_session_id" text NOT NULL,
	"operation_id" text NOT NULL,
	"request_hash" text NOT NULL,
	"conversation_version" integer NOT NULL,
	"profile_version" integer,
	"context_version" text NOT NULL,
	"scenario" text NOT NULL,
	"mode" text NOT NULL,
	"project" text NOT NULL,
	"model" text NOT NULL,
	"status" text NOT NULL,
	"reason" text,
	"deadline" timestamp with time zone NOT NULL,
	"result" jsonb,
	"input_tokens" integer,
	"output_tokens" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "runs" ADD CONSTRAINT "runs_conversation_id_conversations_id_fk" FOREIGN KEY ("conversation_id") REFERENCES "public"."conversations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "model_quota_window_idx" ON "model_quota_buckets" USING btree ("project","model","dimension","window");--> statement-breakpoint
CREATE UNIQUE INDEX "runs_owner_operation_idx" ON "runs" USING btree ("owner_id","operation_id");--> statement-breakpoint
CREATE INDEX "runs_conversation_created_idx" ON "runs" USING btree ("conversation_id","created_at");--> statement-breakpoint
CREATE INDEX "runs_project_status_idx" ON "runs" USING btree ("project","status");