import { createHash } from "crypto";
import type { Ctx } from "./context";
import { fixedToken, uid } from "./util";
import { APP_URL, orgId, restaurantId, userId } from "./world";

/**
 * What the platform and team screens need on top of the rest of the world:
 *
 *  - team invitations at alte-muehle in every state a list shows: one open,
 *    one whose link has run out, one the person declined. Without them the
 *    "Einladungen" lists of the team page and of the platform's user page
 *    are empty, and nobody sees their three states;
 *  - one archived restaurant, so the platform's restaurant list, its filter
 *    "Archiviert", the organisation overview's section "Archiviert" and the
 *    restaurant switcher have one to show.
 *
 * Pure like the rest of the seed: it only changes ctx.rows and ctx.manifest.
 * Runs after the organisation owners are settled.
 */

const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");

export const ARCHIVED_RESTAURANT_KEY = "wirtshaus-am-dom";

export function seedPlatform(ctx: Ctx) {
  const { clock, rows, manifest } = ctx;

  // ── Team invitations ────────────────────────────────────────────
  const muehle = restaurantId("alte-muehle");
  const inviter = userId("kathrin");
  const invitations: {
    label: string;
    firstName: string;
    lastName: string;
    email: string;
    role: "host" | "service" | "manager";
    status: "pending" | "declined";
    sentAt: Date;
    expiresAt: Date;
    respondedAt?: Date;
    note: string;
  }[] = [
    {
      label: "team-invite-open",
      firstName: "Paulina",
      lastName: "Offen",
      email: "paulina.offen@example.com",
      role: "host",
      status: "pending",
      sentAt: clock.minutesAgo(3 * 60),
      expiresAt: clock.inMinutes(69 * 60),
      note: "Open team invitation at alte-muehle as Empfang (69 h left). No account exists for the address.",
    },
    {
      label: "team-invite-expired",
      firstName: "Emil",
      lastName: "Abgelaufen",
      email: "emil.abgelaufen@example.com",
      role: "service",
      status: "pending",
      sentAt: clock.minutesAgo(6 * 24 * 60),
      expiresAt: clock.minutesAgo(3 * 24 * 60),
      note: "Team invitation at alte-muehle as Service that ran out three days ago. The link says so; the list offers to send it again.",
    },
    {
      label: "team-invite-declined",
      firstName: "Dora",
      lastName: "Dankend",
      email: "dora.dankend@example.com",
      role: "manager",
      status: "declined",
      sentAt: clock.minutesAgo(2 * 24 * 60),
      expiresAt: clock.inMinutes(24 * 60),
      respondedAt: clock.minutesAgo(26 * 60),
      note: "Team invitation at alte-muehle as Manager that the person declined yesterday.",
    },
  ];
  for (const inv of invitations) {
    const token = fixedToken(inv.label);
    rows.teamInvitations.push({
      id: uid("team-invitation", inv.label),
      restaurantId: muehle,
      email: inv.email,
      firstName: inv.firstName,
      lastName: inv.lastName,
      role: inv.role,
      customRoleId: null,
      token: sha256(token),
      status: inv.status,
      invitedBy: inviter,
      expiresAt: inv.expiresAt,
      sentAt: inv.sentAt,
      respondedAt: inv.respondedAt ?? null,
      createdAt: inv.sentAt,
    });
    manifest.secrets.push({
      group: "Team invitation links",
      label: inv.label,
      value: `${APP_URL}/invite/team?token=${token}`,
      note: inv.note,
    });
  }

  // ── An archived restaurant ──────────────────────────────────────
  const archivedAt = clock.at(-40, "16:20");
  const createdAt = clock.at(-420, "09:30");
  rows.restaurants.push({
    id: restaurantId(ARCHIVED_RESTAURANT_KEY),
    orgId: orgId("kette"),
    slug: ARCHIVED_RESTAURANT_KEY,
    name: "Wirtshaus am Dom",
    plan: "kette",
    status: "archived",
    archivedAt,
    statusBeforeArchive: "active",
    // The switch it had when it was archived; restoring brings it back online.
    bookingPageActive: true,
    country: "DE",
    city: "Mainz",
    address: "Domplatz 4",
    phone: "+49 6131 555 0140",
    email: "dom@wirtshausgruppe.test",
    ownerEmail: "kathrin.berger@wirtshausgruppe.test",
    createdAt,
    updatedAt: archivedAt,
  });
  manifest.restaurants.push({
    key: ARCHIVED_RESTAURANT_KEY,
    id: restaurantId(ARCHIVED_RESTAURANT_KEY),
    slug: ARCHIVED_RESTAURANT_KEY,
    name: "Wirtshaus am Dom",
    status: "archived",
    plan: "kette",
    org: "kette",
    language: "de",
    special:
      "Archived 40 days ago by its organisation (status before: active). Does not count against the plan, takes no online booking, the admin is read-only for the organisation's owner. No tables, hours or reservations. Restoring it needs a free place: the kette plan has three and all are taken, so the restore is refused until another restaurant is archived.",
  });
  manifest.facts.push({
    group: "Platform",
    text: 'Team invitations at alte-muehle: one open, one expired, one declined (links under "Team invitation links"). One archived restaurant: wirtshaus-am-dom in the kette organisation.',
  });
}
