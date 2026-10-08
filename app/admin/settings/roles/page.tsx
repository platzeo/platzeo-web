import { RolesPage } from "@/components/admin/access/roles-page";

/**
 * /admin/settings/roles: what each built-in role may do, and the custom
 * roles of the active restaurant. Opened with `staff.read` or
 * `roles.manage`; creating and changing custom roles needs `roles.manage`.
 */
export default function AdminRolesPage() {
  return <RolesPage />;
}
