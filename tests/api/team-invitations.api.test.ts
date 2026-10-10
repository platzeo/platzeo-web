/**
 * Team invitations (W-107), over real HTTP with the mails read from Mailpit.
 *
 * Adding a member always creates a pending invitation and one mail; the
 * inviter's answer does not depend on whether the address has an account;
 * the membership (and for a new address the account) exists only after the
 * person accepted; invitations expire, can be sent again, withdrawn and
 * declined; nobody offers, re-sends or withdraws a role they do not hold.
 */
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { forgetLogins, login, tryLogin, tryProviderLogin } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { auditMark, auditSince, secretsIn } from "../helpers/events";
import { createUser } from "../helpers/fixtures";
import { request, type CookieJar, type TestResponse } from "../helpers/http";
import { mailLink, mailsTo, waitForMail } from "../helpers/mailpit";
import { addMember, buildRolesWorld, sessionOf, type RolesWorld } from "../helpers/roles";

let world: RolesWorld;
let owner: CookieJar;
let manager: CookieJar;
let host: CookieJar;

const json = <T = Record<string, unknown>>(res: TestResponse) => res.json<T>();
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const tokenOf = (link: string) => new URL(link).searchParams.get("token") ?? "";

type Invitation = {
  id: string;
  email: string;
  roleLabel: string;
  state: string;
  manageable: boolean;
  invitedBy: string | null;
};
type Team = { members: Array<{ userId: string; email: string; role: string }>; invitations: Invitation[] };

async function team(jar: CookieJar = owner): Promise<Team> {
  return json<Team>(await request("/api/admin/team", { jar }));
}

function invite(jar: CookieJar, email: string, extra: Record<string, unknown> = { role: "host" }) {
  return request("/api/admin/team", {
    jar,
    json: { firstName: "Ina", lastName: "Eingeladen", email, ...extra },
  });
}

/** Invite and return the invitation id together with the token of the mail. */
async function invited(email: string, extra?: Record<string, unknown>, jar: CookieJar = owner) {
  const res = await invite(jar, email, extra);
  expect(res.status, res.body).toBe(201);
  const mail = await waitForMail({ to: email, subject: "Einladung ins Team" });
  return { id: json<{ invitationId: string }>(res).invitationId, mail, token: tokenOf(mailLink(mail, "/invite/team")) };
}

const answer = (body: Record<string, unknown>, jar?: CookieJar) =>
  request("/api/auth/team-invitation", { method: "POST", json: body, ...(jar ? { jar } : {}) });
const look = (token: string, jar?: CookieJar) =>
  request(`/api/auth/team-invitation?token=${encodeURIComponent(token)}`, jar ? { jar } : {});

async function membership(userId: string, restaurantId = world.a1.restaurant.id) {
  const [row] = await db
    .select()
    .from(schema.userRestaurants)
    .where(and(eq(schema.userRestaurants.userId, userId), eq(schema.userRestaurants.restaurantId, restaurantId)));
  return row ?? null;
}

async function userByEmail(email: string) {
  const [row] = await db.select().from(schema.users).where(eq(schema.users.email, email));
  return row ?? null;
}

beforeAll(async () => {
  await resetDb();
  forgetLogins();
  world = await buildRolesWorld();
  owner = await sessionOf(world.members.restaurant_owner);
  manager = await sessionOf(world.members.manager);
  host = await sessionOf(world.members.host);
}, 120_000);

// ── Inviting ────────────────────────────────────────────────────────

describe("inviting somebody", () => {
  it("answers the same for a new address and for one that has an account, and creates nothing but the invitation", async () => {
    const fresh = uniqueEmail("neu");
    const known = await createUser({ role: "host", orgId: world.orgB.id, firstName: "Fremde", lastName: "Person" });

    const a = await invite(owner, fresh);
    const b = await invite(owner, known.email);
    expect(a.status, a.body).toBe(201);
    expect(b.status, b.body).toBe(201);
    const shape = (res: TestResponse) => {
      const body = json<Record<string, unknown>>(res);
      return { keys: Object.keys(body).sort(), emailSent: body.emailSent };
    };
    expect(shape(a)).toEqual(shape(b));
    expect(shape(a).keys).toEqual(["email", "emailSent", "expiresAt", "invitationId"]);

    // No account for the new address, no membership for the known one.
    expect(await userByEmail(fresh)).toBeNull();
    expect(await membership(known.user.id)).toBeNull();

    // One mail each, with the same subject and the same kind of link.
    const mailA = await waitForMail({ to: fresh, subject: "Einladung ins Team" });
    const mailB = await waitForMail({ to: known.email, subject: "Einladung ins Team" });
    expect(mailA.subject).toBe(mailB.subject);
    expect(mailLink(mailA, "/invite/team")).toMatch(/\/invite\/team\?token=/);
    expect(mailLink(mailB, "/invite/team")).toMatch(/\/invite\/team\?token=/);
    expect((await mailsTo(fresh)).length).toBe(1);
    expect((await mailsTo(known.email)).length).toBe(1);
    // The mail greets with the name the inviter typed, not the one on file.
    expect(mailB.html).toContain("Guten Tag Ina");
    expect(mailB.html).not.toContain("Fremde");

    // The list shows both as open invitations and neither as a member.
    const list = await team();
    for (const email of [fresh, known.email]) {
      expect(list.members.find((m) => m.email === email)).toBeUndefined();
      expect(list.invitations.find((i) => i.email === email)).toMatchObject({
        state: "pending",
        roleLabel: "Empfang",
        manageable: true,
      });
    }
    // Only the hash of the token is stored.
    const token = tokenOf(mailLink(mailA, "/invite/team"));
    const [row] = await db.select().from(schema.teamInvitations).where(eq(schema.teamInvitations.email, fresh));
    expect(row.token).toBe(sha256(token));
    expect(row.expiresAt.getTime() - Date.now()).toBeGreaterThan(71 * 3600_000);
    expect(row.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(72 * 3600_000);
  });

  it("refuses a second invitation for the same address and an address that is in the team already", async () => {
    const email = uniqueEmail("doppelt");
    expect((await invite(owner, email)).status).toBe(201);
    const again = await invite(owner, email.toUpperCase());
    expect(again.status).toBe(409);
    expect(json<{ code: string }>(again).code).toBe("ALREADY_INVITED");

    const member = await invite(owner, world.members.host.email);
    expect(member.status).toBe(409);
    expect(json<{ code: string }>(member).code).toBe("ALREADY_MEMBER");
  });

  it("keeps the guard rails: nobody offers, re-sends or withdraws a role they do not hold", async () => {
    const refused = await invite(manager, uniqueEmail("inhaber"), { role: "restaurant_owner" });
    expect(refused.status).toBe(403);
    expect(json<{ code: string }>(refused).code).toBe("CANNOT_GRANT");
    expect((await invite(host, uniqueEmail("x"))).status).toBe(403);
    expect((await invite(owner, uniqueEmail("y"), { customRoleId: world.b1.customRole.id })).status).toBe(400);

    // The owner invites an owner; the manager sees it and cannot touch it.
    const ownerInvite = await invited(uniqueEmail("zweite-inhaberin"), { role: "restaurant_owner" });
    const seen = (await team(manager)).invitations.find((i) => i.id === ownerInvite.id);
    expect(seen).toMatchObject({ manageable: false });
    const resend = await request(`/api/admin/team/invitations/${ownerInvite.id}/resend`, { method: "POST", jar: manager });
    const withdraw = await request(`/api/admin/team/invitations/${ownerInvite.id}`, { method: "DELETE", jar: manager });
    expect([resend.status, withdraw.status]).toEqual([403, 403]);
    expect(json<{ code: string }>(withdraw).code).toBe("CANNOT_GRANT");
    // A manager may invite what a manager holds.
    expect((await invite(manager, uniqueEmail("service"), { role: "service" })).status).toBe(201);
  });

  it("an invitation of another restaurant is not found", async () => {
    const [foreign] = await db
      .insert(schema.teamInvitations)
      .values({
        restaurantId: world.b1.restaurant.id,
        email: uniqueEmail("fremd"),
        firstName: "F",
        lastName: "R",
        role: "host",
        token: sha256(`fremd-${Date.now()}`),
        expiresAt: new Date(Date.now() + 3600_000),
      })
      .returning();
    expect((await request(`/api/admin/team/invitations/${foreign.id}`, { method: "DELETE", jar: owner })).status).toBe(404);
    expect((await request(`/api/admin/team/invitations/${foreign.id}/resend`, { method: "POST", jar: owner })).status).toBe(404);
    expect((await request(`/api/admin/team/invitations/abc`, { method: "DELETE", jar: owner })).status).toBe(404);
    const [still] = await db.select().from(schema.teamInvitations).where(eq(schema.teamInvitations.id, foreign.id));
    expect(still.status).toBe("pending");
    expect((await team()).invitations.find((i) => i.id === foreign.id)).toBeUndefined();
  });
});

// ── Answering ───────────────────────────────────────────────────────

describe("the invited person", () => {
  it("without an account sets a password; account and membership exist from then on", async () => {
    const email = uniqueEmail("ohne-konto");
    const { token, id } = await invited(email, { role: "service" });

    const seen = json<Record<string, unknown>>(await look(token));
    expect(seen).toMatchObject({
      state: "pending",
      restaurantName: world.a1.restaurant.name,
      roleLabel: "Service",
      firstName: "Ina",
      email,
      hasAccount: false,
      signedInAs: null,
    });

    // Looking at the page creates nothing; a short password is refused.
    expect(await userByEmail(email)).toBeNull();
    const short = await answer({ token, action: "accept", password: "kurz" });
    expect(short.status).toBe(400);
    expect(json<{ errors: Record<string, string> }>(short).errors.password).toBeTruthy();
    expect((await answer({ token, action: "accept" })).status).toBe(400);
    expect(await userByEmail(email)).toBeNull();

    const mark = await auditMark();
    const accepted = await answer({ token, action: "accept", password: "Ein-gutes-Passwort-2026" });
    expect(accepted.status, accepted.body).toBe(200);
    expect(json(accepted)).toMatchObject({ state: "accepted", created: true, restaurantId: world.a1.restaurant.id });
    // The page signs the new member in with it, once.
    const ticket = json<{ ticket: string }>(accepted).ticket;
    expect((await tryProviderLogin("ticket", { ticket })).ok).toBe(true);
    expect((await tryProviderLogin("ticket", { ticket })).ok).toBe(false);

    const user = (await userByEmail(email))!;
    expect(user).toMatchObject({ firstName: "Ina", lastName: "Eingeladen", role: "service", orgId: world.orgA.id });
    expect(await membership(user.id)).toMatchObject({ role: "service", customRoleId: null });
    expect((await tryLogin(email, "Ein-gutes-Passwort-2026")).ok).toBe(true);

    // (The login above wrote its own entry; only the team's are looked at.)
    const entries = (await auditSince(mark)).filter((e) => e.area === "team");
    expect(entries.map((e) => e.action)).toEqual(["team.invitation.accepted"]);
    expect(entries[0]).toMatchObject({
      restaurantId: world.a1.restaurant.id,
      area: "team",
      entityType: "user",
      entityId: user.id,
      entityLabel: "Ina Eingeladen",
    });
    expect(entries[0].changes).toEqual([{ field: "role", from: null, to: "Service" }]);
    expect(secretsIn(entries, [email, token])).toEqual([]);

    // The link is used up, and the list shows a member instead of an invitation.
    expect(json(await look(token))).toMatchObject({ state: "accepted" });
    expect((await answer({ token, action: "accept", password: "Noch-ein-Passwort-2026" })).status).toBe(409);
    const list = await team();
    expect(list.invitations.find((i) => i.id === id)).toBeUndefined();
    expect(list.members.find((m) => m.email === email)).toMatchObject({ role: "service" });
  });

  it("with an account has to be signed in as that account to accept", async () => {
    const person = await createUser({ role: "host", orgId: world.orgB.id, firstName: "Berta", lastName: "Bekannt" });
    const other = await createUser({ role: "host", orgId: world.orgB.id });
    const { token } = await invited(person.email, { role: "manager" });

    expect(json(await look(token))).toMatchObject({ state: "pending", hasAccount: true, signedInAs: null });

    // Not signed in, and a password does not help: no second account, no takeover.
    const anonymous = await answer({ token, action: "accept", password: "Ein-gutes-Passwort-2026" });
    expect(anonymous.status).toBe(401);
    expect(json<{ code: string }>(anonymous).code).toBe("LOGIN_REQUIRED");

    forgetLogins();
    const otherJar = await login(other.email, other.password);
    expect(json(await look(token, otherJar))).toMatchObject({ signedInAs: { email: other.email, matches: false } });
    const wrong = await answer({ token, action: "accept" }, otherJar);
    expect(wrong.status).toBe(403);
    expect(json<{ code: string }>(wrong).code).toBe("WRONG_ACCOUNT");
    expect(await membership(person.user.id)).toBeNull();
    expect(await membership(other.user.id)).toBeNull();
    expect((await tryLogin(person.email, person.password)).ok).toBe(true);

    forgetLogins();
    const jar = await login(person.email, person.password);
    expect(json(await look(token, jar))).toMatchObject({ signedInAs: { email: person.email, matches: true } });
    const mark = await auditMark();
    const accepted = await answer({ token, action: "accept" }, jar);
    expect(accepted.status, accepted.body).toBe(200);
    expect(json(accepted)).toMatchObject({ state: "accepted", created: false });
    expect(await membership(person.user.id)).toMatchObject({ role: "manager" });
    // Name, password and organisation of the account are untouched.
    expect(await userByEmail(person.email)).toMatchObject({ firstName: "Berta", lastName: "Bekannt", orgId: world.orgB.id });
    expect((await auditSince(mark)).map((e) => [e.action, e.entityLabel])).toEqual([
      ["team.invitation.accepted", "Berta Bekannt"],
    ]);

    // The new restaurant can be opened right away.
    const open = await request("/api/admin/me/restaurant", { method: "POST", jar, json: { restaurantId: world.a1.restaurant.id } });
    expect(open.status, open.body).toBe(200);
    expect((await request("/api/admin/team", { jar })).status).toBe(200);
  });

  it("can decline with the link alone; nothing is created and the restaurant sees it", async () => {
    const person = await createUser({ role: "host", orgId: world.orgB.id, firstName: "Katja", lastName: "Kennt" });
    const fresh = uniqueEmail("nein-danke");
    const entries: Array<Record<string, unknown>> = [];
    for (const email of [person.email, fresh]) {
      const { token, id } = await invited(email);
      const mark = await auditMark();
      const declined = await answer({ token, action: "decline" });
      expect(declined.status, declined.body).toBe(200);
      expect(json(declined)).toMatchObject({ state: "declined" });
      const written = await auditSince(mark);
      expect(written.map((e) => e.action)).toEqual(["team.invitation.declined"]);
      expect(written[0].entityId).toBe(id);
      // Neither the address nor the account behind it is in the entry.
      expect(secretsIn(written, [email, token, "Katja", "Kennt", person.user.id])).toEqual([]);
      // What may differ between the two entries: their own id and time, and
      // the invitation they are about.
      const { id: _id, createdAt: _at, entityId: _entity, ...rest } = written[0] as Record<string, unknown>;
      void [_id, _at, _entity];
      entries.push(rest);
      expect(json(await look(token))).toMatchObject({ state: "declined" });
      expect((await answer({ token, action: "accept", password: "Ein-gutes-Passwort-2026" })).status).toBe(409);
      expect((await team()).invitations.find((i) => i.id === id)).toMatchObject({ state: "declined" });
    }
    expect(await userByEmail(fresh)).toBeNull();
    expect(await membership(person.user.id)).toBeNull();

    // The activity log does not tell whether the address has an account,
    // let alone whose (V2M-A1): field by field the same entry, written in
    // the name the inviter typed and by nobody's account.
    expect(entries[0]).toEqual(entries[1]);
    expect(entries[0]).toMatchObject({
      actorKind: "guest",
      actorId: null,
      actorUserId: null,
      actorName: "I. Eingeladen",
      actorVia: null,
      entityType: "invitation",
      entityLabel: "Ina Eingeladen",
    });
  });

  it("gets a plain answer for an unknown, a missing and a used link", async () => {
    expect(json(await look("x".repeat(43)))).toMatchObject({ state: "invalid" });
    expect(json(await request("/api/auth/team-invitation"))).toMatchObject({ state: "missing" });
    expect((await answer({ token: "x".repeat(43), action: "accept", password: "Ein-gutes-Passwort-2026" })).status).toBe(404);
    for (const body of [null, [], { token: 5 }, { token: "x".repeat(43), action: "nehmen" }]) {
      const res = await request("/api/auth/team-invitation", { method: "POST", json: body });
      expect(res.status, JSON.stringify(body)).toBe(400);
    }
    // An activation link of the older kind is not an invitation into a team.
    const [reset] = await db
      .insert(schema.passwordResetTokens)
      .values({
        userId: world.members.viewer.user.id,
        token: sha256("ein-aktivierungslink-fuer-diesen-test"),
        purpose: "invite",
        expiresAt: new Date(Date.now() + 3600_000),
      })
      .returning();
    expect(json(await look("ein-aktivierungslink-fuer-diesen-test"))).toMatchObject({ state: "invalid" });
    await db.delete(schema.passwordResetTokens).where(eq(schema.passwordResetTokens.id, reset.id));
  });
});

// ── Expiry, sending again, withdrawing ──────────────────────────────

describe("an invitation over time", () => {
  it("expires after 72 hours and works again once it was sent again", async () => {
    const email = uniqueEmail("zu-spaet");
    const { token, id } = await invited(email);
    await db
      .update(schema.teamInvitations)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(schema.teamInvitations.id, id));

    expect(json(await look(token))).toMatchObject({ state: "expired", restaurantName: world.a1.restaurant.name });
    expect((await answer({ token, action: "accept", password: "Ein-gutes-Passwort-2026" })).status).toBe(409);
    expect((await answer({ token, action: "decline" })).status).toBe(409);
    expect(await userByEmail(email)).toBeNull();
    expect((await team()).invitations.find((i) => i.id === id)).toMatchObject({ state: "expired" });
    // A new invitation for the address is refused: the old row is sent again instead.
    expect(json<{ code: string }>(await invite(owner, email)).code).toBe("ALREADY_INVITED");

    const mark = await auditMark();
    const resent = await request(`/api/admin/team/invitations/${id}/resend`, { method: "POST", jar: owner });
    expect(resent.status, resent.body).toBe(200);
    expect((await auditSince(mark)).map((e) => e.action)).toEqual(["team.invite.resent"]);
    expect((await team()).invitations.find((i) => i.id === id)).toMatchObject({ state: "pending" });

    // The old link is dead, the new one works.
    expect(json(await look(token))).toMatchObject({ state: "invalid" });
    const mails = await mailsTo(email);
    expect(mails.length).toBe(2);
    const newest = mails.sort((a, b) => b.date.getTime() - a.date.getTime())[0];
    const fresh = tokenOf(mailLink(newest, "/invite/team"));
    expect(fresh).not.toBe(token);
    expect((await answer({ token: fresh, action: "accept", password: "Ein-gutes-Passwort-2026" })).status).toBe(200);
    expect(await userByEmail(email)).not.toBeNull();
    // Nothing left to send again.
    expect((await request(`/api/admin/team/invitations/${id}/resend`, { method: "POST", jar: owner })).status).toBe(409);
  });

  it("can be withdrawn: the link says so and creates nothing", async () => {
    const email = uniqueEmail("zurueck");
    const { token, id } = await invited(email);
    const mark = await auditMark();
    const withdrawn = await request(`/api/admin/team/invitations/${id}`, { method: "DELETE", jar: owner });
    expect(withdrawn.status, withdrawn.body).toBe(200);
    expect((await auditSince(mark)).map((e) => e.action)).toEqual(["team.invitation.withdrawn"]);

    expect(json(await look(token))).toMatchObject({ state: "withdrawn" });
    expect((await answer({ token, action: "accept", password: "Ein-gutes-Passwort-2026" })).status).toBe(409);
    expect(await userByEmail(email)).toBeNull();
    expect((await team()).invitations.find((i) => i.id === id)).toBeUndefined();
    // The address can be invited afresh.
    expect((await invite(owner, email)).status).toBe(201);
  });

  it("a declined invitation can be sent again or removed from the list", async () => {
    const email = uniqueEmail("abgelehnt");
    const { token, id } = await invited(email);
    expect((await answer({ token, action: "decline" })).status).toBe(200);
    expect((await request(`/api/admin/team/invitations/${id}/resend`, { method: "POST", jar: owner })).status).toBe(200);
    expect((await team()).invitations.find((i) => i.id === id)).toMatchObject({ state: "pending" });

    const mails = (await mailsTo(email)).sort((a, b) => b.date.getTime() - a.date.getTime());
    expect((await answer({ token: tokenOf(mailLink(mails[0], "/invite/team")), action: "decline" })).status).toBe(200);
    const removed = await request(`/api/admin/team/invitations/${id}`, { method: "DELETE", jar: owner });
    expect(removed.status).toBe(200);
    expect(json(removed)).toMatchObject({ removed: true });
    expect((await team()).invitations.find((i) => i.id === id)).toBeUndefined();
  });

  it("an invitation for a custom role gives exactly that role", async () => {
    const email = uniqueEmail("eigene-rolle");
    const { token, id } = await invited(email, { customRoleId: world.a1.customRole.id });
    expect((await team()).invitations.find((i) => i.id === id)).toMatchObject({ roleLabel: world.a1.customRole.name });
    expect((await answer({ token, action: "accept", password: "Ein-gutes-Passwort-2026" })).status).toBe(200);
    const user = (await userByEmail(email))!;
    expect(await membership(user.id)).toMatchObject({ role: "viewer", customRoleId: world.a1.customRole.id });
  });

  it("a member the platform added in the meantime makes sending again pointless", async () => {
    const person = await createUser({ role: "host", orgId: world.orgA.id });
    const { id, token } = await invited(person.email);
    await addMember(person.user.id, world.a1.restaurant.id, "host");
    const resend = await request(`/api/admin/team/invitations/${id}/resend`, { method: "POST", jar: owner });
    expect(resend.status).toBe(409);
    expect(json<{ code: string }>(resend).code).toBe("ALREADY_MEMBER");
    // Accepting changes nothing about the membership that exists.
    forgetLogins();
    const jar = await login(person.email, person.password);
    expect((await answer({ token, action: "accept" }, jar)).status).toBe(200);
    expect(await membership(person.user.id)).toMatchObject({ role: "host" });
  });
});
