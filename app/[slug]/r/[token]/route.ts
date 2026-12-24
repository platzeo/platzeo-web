import { type NextRequest } from "next/server";
import { ownOriginOf } from "@/lib/custom-domain/active";
import { manageUrl } from "@/lib/manage-links";

/** GET /<slug>/r/<token>: the manage link in a text message, short enough to fit (lib/sms/build.ts). */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ slug: string; token: string }> }) {
  const { slug, token } = await params;
  return new Response(null, { status: 302, headers: { Location: manageUrl(slug, "reservation", token, await ownOriginOf(slug)), "Cache-Control": "no-store" } });
}
