CREATE TABLE "conversations" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"child_id" text,
	"subject_name" text NOT NULL,
	"age" jsonb,
	"question" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"operation_id" text NOT NULL,
	"request_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "age" jsonb;--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "operation_id" text;--> statement-breakpoint
ALTER TABLE "profiles" ADD COLUMN "request_hash" text;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "conversations" ADD CONSTRAINT "conversations_child_id_profiles_id_fk" FOREIGN KEY ("child_id") REFERENCES "public"."profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "conversations_owner_created_idx" ON "conversations" USING btree ("owner_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "conversations_owner_operation_idx" ON "conversations" USING btree ("owner_id","operation_id");--> statement-breakpoint
CREATE UNIQUE INDEX "profiles_owner_operation_idx" ON "profiles" USING btree ("owner_id","operation_id");
