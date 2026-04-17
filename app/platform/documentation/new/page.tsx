import { ArticleEditor } from "@/components/platform/article-editor";

export default async function NewArticlePage({
  searchParams,
}: {
  searchParams: Promise<{ categoryId?: string }>;
}) {
  const { categoryId } = await searchParams;
  return <ArticleEditor articleId={null} initialCategoryId={categoryId ?? null} />;
}
