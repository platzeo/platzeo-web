/**
 * What the pages do when the server says that the two-factor login has to be
 * set up first. Happens in a page that was open when the requirement began;
 * a page opened after that is sent there by its layout.
 */
export function followSetupDemand(code: unknown): void {
  if (code !== "TWO_FACTOR_SETUP_REQUIRED" || typeof window === "undefined") return;
  if (window.location.pathname === "/login/two-factor") return;
  const back = `${window.location.pathname}${window.location.search}`;
  // A full load: everything this page holds belongs to a session that may do nothing now.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  window.location.assign(`/login/two-factor?callbackUrl=${encodeURIComponent(back)}`);
}
