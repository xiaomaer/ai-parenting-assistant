CREATE TABLE "category_follows" (
	"owner_id" text NOT NULL,
	"category" text NOT NULL,
	CONSTRAINT "category_follows_owner_id_category_pk" PRIMARY KEY("owner_id","category"),
	CONSTRAINT "category_follows_category" CHECK ("category_follows"."category" IN ('daily-care', 'development', 'communication', 'emotions', 'caregiver'))
);
--> statement-breakpoint
ALTER TABLE "category_follows" ADD CONSTRAINT "category_follows_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;