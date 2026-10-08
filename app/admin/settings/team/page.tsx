import { TeamPage } from "@/components/admin/access/team-page";

/**
 * /admin/settings/team: who works in the active restaurant and with which
 * role. Opened with `staff.read`; inviting, changing a role and removing
 * need `staff.manage` (lib/permissions/navigation.ts and the team routes).
 */
export default function AdminTeamPage() {
  return <TeamPage />;
}
