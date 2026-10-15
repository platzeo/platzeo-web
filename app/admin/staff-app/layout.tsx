import { connection } from "next/server";
import { StaffAppStoreProvider } from "@/components/admin/staff-app-store";
import { staffAppPlayUrl } from "@/lib/staff-app-store";

/**
 * Hands the staff app's Google Play listing (MF-09) to the page. Read per
 * request, so setting the address needs a restart, not a new build.
 */
export default async function StaffAppLayout({ children }: { children: React.ReactNode }) {
  await connection();
  return <StaffAppStoreProvider url={staffAppPlayUrl()}>{children}</StaffAppStoreProvider>;
}
