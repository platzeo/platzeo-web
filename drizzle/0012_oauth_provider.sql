CREATE TABLE IF NOT EXISTS "oauth_clients" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "client_id" varchar(50) NOT NULL,
  "name" varchar(100) NOT NULL,
  "redirect_uris" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "oauth_clients_client_id_idx" ON "oauth_clients" USING btree ("client_id");

CREATE TABLE IF NOT EXISTS "oauth_tokens" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "client_id" varchar(50) NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "access_token" varchar(255) NOT NULL,
  "refresh_token" varchar(255),
  "scope" varchar(255),
  "expires_at" timestamp with time zone NOT NULL,
  "revoked_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "oauth_tokens_access_token_idx" ON "oauth_tokens" USING btree ("access_token");
CREATE UNIQUE INDEX IF NOT EXISTS "oauth_tokens_refresh_token_idx" ON "oauth_tokens" USING btree ("refresh_token");
CREATE INDEX IF NOT EXISTS "oauth_tokens_user_idx" ON "oauth_tokens" USING btree ("user_id");
CREATE INDEX IF NOT EXISTS "oauth_tokens_client_idx" ON "oauth_tokens" USING btree ("client_id");
