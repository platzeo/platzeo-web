/** A restaurant's menu as a PDF, uploaded instead of a link. Server only. */
import { mkdir, unlink, writeFile } from "fs/promises";
import path from "path";
import { rootOrigin } from "@/lib/restaurant-url";

const NAME = "menu.pdf";
const folder = (restaurantId: string) => path.join(process.cwd(), "public", "uploads", restaurantId);
const address = (restaurantId: string) => `/uploads/${restaurantId}/${NAME}`;

/** What the file is, not what it is called: a PDF begins with this. */
export const isPdf = (content: Buffer) => content.subarray(0, 5).toString("latin1") === "%PDF-";

/**
 * Stores the file and answers its full address, which goes where a link
 * would (`menuUrl`). The name stays, so the address carries a version. It is
 * sent as application/pdf and never as a page (next.config.ts, app/uploads).
 */
export async function storeMenu(restaurantId: string, content: Buffer): Promise<string> {
  await mkdir(folder(restaurantId), { recursive: true });
  await writeFile(path.join(folder(restaurantId), NAME), content);
  return `${rootOrigin()}${address(restaurantId)}?v=${Date.now().toString(36)}`;
}

/** Another link was entered, or none: nobody finds the old file any more. */
export async function deleteUnusedMenu(restaurantId: string, menuUrl: string | null): Promise<void> {
  if (menuUrl?.includes(address(restaurantId))) return;
  await unlink(path.join(folder(restaurantId), NAME)).catch(() => {});
}
