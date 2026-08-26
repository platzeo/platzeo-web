-- Per-reservation manage links for guests (view/cancel without an account).
CREATE TABLE IF NOT EXISTS "reservation_manage_tokens" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "reservation_id" uuid NOT NULL REFERENCES "reservations"("id") ON DELETE CASCADE,
  "token" varchar(255) NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "reservation_manage_tokens_token_idx" ON "reservation_manage_tokens" ("token");
CREATE INDEX IF NOT EXISTS "reservation_manage_tokens_reservation_idx" ON "reservation_manage_tokens" ("reservation_id");
