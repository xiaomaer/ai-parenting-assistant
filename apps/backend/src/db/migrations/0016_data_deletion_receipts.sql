CREATE TABLE "data_deletion_operations" (
	"owner_id" text NOT NULL,
	"operation_id" text NOT NULL,
	"request_hash" text NOT NULL,
	"receipt" jsonb NOT NULL,
	CONSTRAINT "data_deletion_operations_owner_id_operation_id_pk" PRIMARY KEY("owner_id","operation_id")
);
--> statement-breakpoint
ALTER TABLE "conversations" ADD COLUMN "deletion_reset_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "data_deletion_operations" ADD CONSTRAINT "data_deletion_operations_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;