-- Editable documentation for platzeo.de.
-- Platform admins edit categories and articles at /platform/documentation;
-- the public /dokumentation pages read from these tables.

CREATE TABLE IF NOT EXISTS "doc_categories" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "slug" varchar(80) NOT NULL,
  "title" varchar(120) NOT NULL,
  "description" text DEFAULT '',
  "icon" varchar(40) DEFAULT 'BookOpen',
  "sort_order" smallint NOT NULL DEFAULT 0,
  "published" boolean NOT NULL DEFAULT true,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "doc_categories_slug_idx" ON "doc_categories" ("slug");
CREATE INDEX IF NOT EXISTS "doc_categories_sort_idx" ON "doc_categories" ("sort_order");

CREATE TABLE IF NOT EXISTS "doc_articles" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "category_id" uuid NOT NULL REFERENCES "doc_categories"("id") ON DELETE CASCADE,
  "slug" varchar(120) NOT NULL,
  "title" varchar(200) NOT NULL,
  "summary" text DEFAULT '',
  "body" text NOT NULL DEFAULT '',
  "sort_order" smallint NOT NULL DEFAULT 0,
  "published" boolean NOT NULL DEFAULT true,
  "updated_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "doc_articles_slug_idx" ON "doc_articles" ("slug");
CREATE INDEX IF NOT EXISTS "doc_articles_category_idx" ON "doc_articles" ("category_id");
CREATE INDEX IF NOT EXISTS "doc_articles_sort_idx" ON "doc_articles" ("sort_order");
