import { loadPublicLoyaltyProgram } from "@/lib/public-restaurant";

export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;

  const program = await loadPublicLoyaltyProgram(slug);
  if (!program) {
    return Response.json({ active: false }, { status: 404 });
  }

  return Response.json(program);
}
