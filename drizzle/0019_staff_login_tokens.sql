CREATE TABLE IF NOT EXISTS "staff_login_tokens" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "token" varchar(64) NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "restaurant_id" uuid NOT NULL REFERENCES "restaurants"("id") ON DELETE CASCADE,
  "created_by" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "expires_at" timestamp with time zone NOT NULL,
  "used_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "staff_login_tokens_token_idx" ON "staff_login_tokens" USING btree ("token");
CREATE INDEX IF NOT EXISTS "staff_login_tokens_user_idx" ON "staff_login_tokens" USING btree ("user_id");
CREATE INDEX IF NOT EXISTS "staff_login_tokens_restaurant_idx" ON "staff_login_tokens" USING btree ("restaurant_id");
