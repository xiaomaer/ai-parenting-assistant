CREATE TABLE "memories" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"child_id" text NOT NULL,
	"source_conversation_id" text NOT NULL,
	"source_run_id" text NOT NULL,
	"text" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"confirmed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "memories_version_positive" CHECK ("memories"."version" > 0),
	CONSTRAINT "memories_text_bound" CHECK (length("memories"."text") between 1 and 1000)
);
--> statement-breakpoint
CREATE TABLE "memory_operations" (
	"owner_id" text NOT NULL,
	"operation_id" text NOT NULL,
	"memory_id" text NOT NULL,
	"request_hash" text NOT NULL,
	CONSTRAINT "memory_operations_owner_id_operation_id_pk" PRIMARY KEY("owner_id","operation_id")
);
--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_id_owner_child" UNIQUE("id","owner_id","child_id");--> statement-breakpoint
ALTER TABLE "memories" ADD CONSTRAINT "memories_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memories" ADD CONSTRAINT "memories_child_owner_fk" FOREIGN KEY ("child_id","owner_id") REFERENCES "public"."profiles"("id","owner_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memories" ADD CONSTRAINT "memories_source_conversation_fk" FOREIGN KEY ("source_conversation_id","owner_id","child_id") REFERENCES "public"."conversations"("id","owner_id","child_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memories" ADD CONSTRAINT "memories_source_run_fk" FOREIGN KEY ("source_run_id","owner_id","source_conversation_id") REFERENCES "public"."runs"("id","owner_id","conversation_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memory_operations" ADD CONSTRAINT "memory_operations_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "memories_owner_child_confirmed_idx" ON "memories" USING btree ("owner_id","child_id","confirmed_at","id");
