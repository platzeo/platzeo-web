import { ConnectedAppsPage } from "@/components/admin/access/connected-apps-page";

/**
 * /admin/settings/connected-apps: the applications connected to the active
 * restaurant through OAuth. Opened and used with
 * `integrations.oauth.authorize`.
 */
export default function AdminConnectedAppsPage() {
  return <ConnectedAppsPage />;
}
