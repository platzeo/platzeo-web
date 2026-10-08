import { ApiKeysPage } from "@/components/admin/access/api-keys-page";

/**
 * /admin/settings/api-keys: the API keys of the active restaurant. Opened
 * with `apikeys.read`; creating and revoking need `apikeys.manage`.
 */
export default function AdminApiKeysPage() {
  return <ApiKeysPage />;
}
