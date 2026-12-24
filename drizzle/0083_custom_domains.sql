-- A restaurant's own name for its booking page, reservierung.alte-muehle.de
-- (lib/custom-domain). One row per name, so no two restaurants have the same.
--
-- A name a restaurant gave up stays with released_at set for as long as it
-- points to us: links in old mails keep leading to the restaurant, and nobody
-- else can take the name before its owner has changed the DNS entry.
--
-- target_code is the restaurant's own target, <code>.kunden.platzeo.de: a
-- name counts only when its CNAME leads there, so nobody can claim a name
-- whose DNS entry was made for somebody else.
--
-- restaurants.custom_domain was never served. Its values move here as names
-- that wait for their DNS entry, without those nobody may enter today, and
-- the column is emptied. The version that is live while this runs still
-- selects the column, so a later migration drops it. Idempotent.

CREATE TABLE IF NOT EXISTS "custom_domains" (
  "name" varchar(253) PRIMARY KEY NOT NULL,
  "restaurant_id" uuid REFERENCES "restaurants"("id") ON DELETE SET NULL,
  "target_code" varchar(16) NOT NULL,
  "state" varchar(12) DEFAULT 'waiting' NOT NULL,
  "needs_txt" boolean DEFAULT false NOT NULL,
  "with_www" boolean DEFAULT false NOT NULL,
  "problem" varchar(20),
  "detail" text,
  "lost_at" timestamp with time zone,
  "silent_since" timestamp with time zone,
  "silent_mail_at" timestamp with time zone,
  "expires_at" timestamp with time zone,
  "certificate_mail_at" timestamp with time zone,
  "failures" smallint DEFAULT 0 NOT NULL,
  "retry_at" timestamp with time zone,
  "checked_at" timestamp with time zone,
  "next_check_at" timestamp with time zone DEFAULT now() NOT NULL,
  "released_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "custom_domains_restaurant_idx" ON "custom_domains" USING btree ("restaurant_id")
  WHERE "released_at" IS NULL;
CREATE INDEX IF NOT EXISTS "custom_domains_next_check_idx" ON "custom_domains" USING btree ("next_check_at");

INSERT INTO "custom_domains" ("name", "restaurant_id", "target_code", "needs_txt")
SELECT lower("custom_domain"), "id", substr(md5(random()::text || "id"::text), 1, 10), true
FROM "restaurants"
WHERE lower("custom_domain") ~ '^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+([a-z]{2,63}|xn--[a-z0-9-]{2,59})$'
  AND lower("custom_domain") !~ '(^|\.)(platzeo\.de|platzeo\.rbm\.systems|localhost)$'
ON CONFLICT DO NOTHING;
UPDATE "restaurants" SET "custom_domain" = NULL WHERE "custom_domain" IS NOT NULL;
