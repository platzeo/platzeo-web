CREATE TABLE IF NOT EXISTS "doc_categories" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "slug" varchar(80) NOT NULL,
  "title" varchar(120) NOT NULL,
  "description" text DEFAULT '',
  "icon" varchar(40) DEFAULT 'BookOpen',
  "sort_order" smallint DEFAULT 0 NOT NULL,
  "published" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "doc_categories_slug_idx" ON "doc_categories" ("slug");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "doc_categories_sort_idx" ON "doc_categories" ("sort_order");
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "doc_articles" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "category_id" uuid NOT NULL REFERENCES "doc_categories"("id") ON DELETE CASCADE,
  "slug" varchar(120) NOT NULL,
  "title" varchar(200) NOT NULL,
  "summary" text DEFAULT '',
  "body" text DEFAULT '' NOT NULL,
  "sort_order" smallint DEFAULT 0 NOT NULL,
  "published" boolean DEFAULT true NOT NULL,
  "updated_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "doc_articles_slug_idx" ON "doc_articles" ("slug");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "doc_articles_category_idx" ON "doc_articles" ("category_id");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "doc_articles_sort_idx" ON "doc_articles" ("sort_order");
