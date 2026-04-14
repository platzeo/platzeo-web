CREATE TABLE IF NOT EXISTS "reservation_manage_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reservation_id" uuid NOT NULL,
	"token" varchar(255) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "reservation_manage_tokens_token_idx" ON "reservation_manage_tokens" USING btree ("token");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "reservation_manage_tokens_reservation_idx" ON "reservation_manage_tokens" USING btree ("reservation_id");
--> statement-breakpoint
DO $$ BEGIN
 ALTER TABLE "reservation_manage_tokens" ADD CONSTRAINT "reservation_manage_tokens_reservation_id_reservations_id_fk" FOREIGN KEY ("reservation_id") REFERENCES "public"."reservations"("id") ON DELETE cascade ON UPDATE no action;
EXCEPTION
 WHEN duplicate_object THEN null;
END $$;
