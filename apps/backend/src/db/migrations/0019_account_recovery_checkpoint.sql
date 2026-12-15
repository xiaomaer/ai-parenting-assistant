CREATE TABLE "account_recovery_checkpoint" (
	"singleton" boolean PRIMARY KEY DEFAULT true NOT NULL,
	"journal_id" uuid NOT NULL,
	"last_deletion_id" uuid,
	CONSTRAINT "account_recovery_singleton" CHECK ("account_recovery_checkpoint"."singleton")
);
