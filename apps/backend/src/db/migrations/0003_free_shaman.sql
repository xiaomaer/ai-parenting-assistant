ALTER TABLE "conversations" ADD COLUMN "history_start_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "input_text" text;