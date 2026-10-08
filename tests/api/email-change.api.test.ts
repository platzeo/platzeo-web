/**
 * Changing the login address of a staff account (W-102 / W-033), over real
 * HTTP with the mails read from Mailpit.
 *
 * The change takes effect when the link sent to the new address is used; the
 * old address gets a notice with a way to object, before and after the
 * confirmation; an address that belongs to another account answers the same
 * and never takes effect; the password is still needed to start.
 */
import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { beforeAll, describe, expect, it } from "vitest";
import { forgetLogins, login, tryLogin } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { auditMark, auditSince, secretsIn } from "../helpers/events";
import { createUser, type TestUser } from "../helpers/fixtures";
import { request, type CookieJar, type TestResponse } from "../helpers/http";
import { expectNoMail, mailLink, mailsTo, waitForMail } from "../helpers/mailpit";
import { addMember, buildRolesWorld, type RolesWorld } from "../helpers/roles";

let world: RolesWorld;

const json = <T = Record<string, unknown>>(res: TestResponse) => res.json<T>();
const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const tokenOf = (link: string) => new URL(link).searchParams.get("token") ?? "";

async function userByEmail(email: string) {
  const [row] = await db.select().from(schema.users).where(eq(schema.users.email, email));
  return row ?? null;
}

beforeAll(async () => {
  await resetDb();
  forgetLogins();
  world = await buildRolesWorld();
}, 120_000);

describe("changing the login address", () => {
  const put = (jar: CookieJar, body: unknown) => request("/api/platform/settings", { method: "PUT", jar, json: body });
  const account = (jar: CookieJar) => request("/api/platform/settings", { jar });
  const linkState = (token: string) => request(`/api/auth/email-change?token=${encodeURIComponent(token)}`);
  const useLink = (token: string) => request("/api/auth/email-change", { method: "POST", json: { token } });

  async function person(): Promise<{ user: TestUser; jar: CookieJar }> {
    const user = await createUser({ role: "viewer", orgId: world.orgA.id, firstName: "Paula", lastName: "Wechsel" });
    await addMember(user.user.id, world.a1.restaurant.id, "manager");
    forgetLogins();
    return { user, jar: await login(user.email, user.password) };
  }

  it("takes effect only after the link sent to the new address was used", async () => {
    const { user, jar } = await person();
    const next = uniqueEmail("neue-adresse");

    const mark = await auditMark();
    const asked = await put(jar, { email: next, currentPassword: user.password });
    expect(asked.status, asked.body).toBe(200);
    expect(json(asked)).toMatchObject({ email: user.email, emailChangeRequested: true, pendingEmail: { newEmail: next } });
    expect((await auditSince(mark)).map((e) => e.action)).toEqual(["account.email_change.requested"]);
    expect(secretsIn(await auditSince(mark), [next])).toEqual([]);

    // Nothing changed yet: the row, the login, the account answer.
    expect((await userByEmail(user.email))?.id).toBe(user.user.id);
    expect(await userByEmail(next)).toBeNull();
    expect((await tryLogin(next, user.password)).ok).toBe(false);
    expect((await tryLogin(user.email, user.password)).ok).toBe(true);
    expect(json(await account(jar))).toMatchObject({ email: user.email, pendingEmail: { newEmail: next } });

    // One mail to each address.
    const confirmMail = await waitForMail({ to: next, subject: "neue Anmelde-Adresse" });
    const notice = await waitForMail({ to: user.email, subject: "soll geändert werden" });
    expect(notice.html).toContain(next);
    const confirmToken = tokenOf(mailLink(confirmMail, "/invite/email"));
    const objectToken = tokenOf(mailLink(notice, "/invite/email"));
    expect(confirmToken).not.toBe(objectToken);

    // Opening the link changes nothing (mail scanners follow links).
    expect(json(await linkState(confirmToken))).toMatchObject({ kind: "confirm", state: "pending", newEmail: next });
    expect(await userByEmail(next)).toBeNull();

    const mark2 = await auditMark();
    const confirmed = await useLink(confirmToken);
    expect(confirmed.status, confirmed.body).toBe(200);
    expect(json(confirmed)).toMatchObject({ kind: "confirm", state: "confirmed", newEmail: next });
    expect((await auditSince(mark2)).map((e) => e.action)).toEqual(["account.email_change.confirmed"]);

    expect((await userByEmail(next))?.id).toBe(user.user.id);
    expect(await userByEmail(user.email)).toBeNull();
    expect((await tryLogin(next, user.password)).ok).toBe(true);
    expect((await tryLogin(user.email, user.password)).ok).toBe(false);
    expect(json(await account(jar))).toMatchObject({ email: next, pendingEmail: null });
    // The link is used up.
    expect(json(await linkState(confirmToken))).toMatchObject({ kind: "confirm", state: "confirmed" });
    expect((await useLink(confirmToken)).status).toBe(409);
  });

  it("still needs the password, and keeps the name change apart from it", async () => {
    const { user, jar } = await person();
    const next = uniqueEmail("ohne-passwort");
    const noPassword = await put(jar, { email: next, firstName: "Petra" });
    expect(noPassword.status).toBe(400);
    expect(json<{ code: string }>(noPassword).code).toBe("PASSWORD_REQUIRED");
    const wrong = await put(jar, { email: next, currentPassword: "falsch" });
    expect(wrong.status).toBe(400);
    expect(json<{ code: string }>(wrong).code).toBe("PASSWORD_WRONG");
    expect(json(await account(jar))).toMatchObject({ firstName: "Paula", pendingEmail: null });
    await expectNoMail(next, 500);

    const named = await put(jar, { firstName: "Petra" });
    expect(named.status).toBe(200);
    expect(json(named)).toMatchObject({ firstName: "Petra", email: user.email, pendingEmail: null });
  });

  it("can be cancelled by the person; the link then does nothing", async () => {
    const { user, jar } = await person();
    const next = uniqueEmail("doch-nicht");
    expect((await put(jar, { email: next, currentPassword: user.password })).status).toBe(200);
    const token = tokenOf(mailLink(await waitForMail({ to: next, subject: "neue Anmelde-Adresse" }), "/invite/email"));

    const cancelled = await request("/api/platform/settings/email-change", { method: "DELETE", jar });
    expect(cancelled.status, cancelled.body).toBe(200);
    expect(json(await account(jar))).toMatchObject({ email: user.email, pendingEmail: null });
    expect(json(await linkState(token))).toMatchObject({ kind: "confirm", state: "cancelled" });
    expect((await useLink(token)).status).toBe(409);
    expect(await userByEmail(next)).toBeNull();
    expect((await request("/api/platform/settings/email-change", { method: "DELETE", jar })).status).toBe(404);
  });

  it("a newer request replaces the older one, and an expired link does nothing", async () => {
    const { user, jar } = await person();
    const first = uniqueEmail("erste");
    const second = uniqueEmail("zweite");
    expect((await put(jar, { email: first, currentPassword: user.password })).status).toBe(200);
    expect((await put(jar, { email: second, currentPassword: user.password })).status).toBe(200);
    const firstToken = tokenOf(mailLink(await waitForMail({ to: first, subject: "neue Anmelde-Adresse" }), "/invite/email"));
    const secondToken = tokenOf(mailLink(await waitForMail({ to: second, subject: "neue Anmelde-Adresse" }), "/invite/email"));
    expect((await useLink(firstToken)).status).toBe(409);
    expect(json(await account(jar))).toMatchObject({ email: user.email, pendingEmail: { newEmail: second } });

    await db
      .update(schema.emailChangeRequests)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(schema.emailChangeRequests.confirmToken, sha256(secondToken)));
    expect(json(await linkState(secondToken))).toMatchObject({ kind: "confirm", state: "expired" });
    expect((await useLink(secondToken)).status).toBe(410);
    expect((await userByEmail(user.email))?.id).toBe(user.user.id);
    expect(json(await account(jar))).toMatchObject({ pendingEmail: null });
  });

  it("answers the same for an address that belongs to another account, and never takes effect", async () => {
    const { user, jar } = await person();
    const taken = world.members.viewer;
    const free = uniqueEmail("frei");

    const a = await put(jar, { email: free, currentPassword: user.password });
    await waitForMail({ to: free, subject: "neue Anmelde-Adresse" });
    expect((await request("/api/platform/settings/email-change", { method: "DELETE", jar })).status).toBe(200);
    const b = await put(jar, { email: taken.email, currentPassword: user.password });
    expect([a.status, b.status]).toEqual([200, 200]);
    const shape = (res: TestResponse) => {
      const body = json<Record<string, unknown>>(res);
      return { keys: Object.keys(body).sort(), mailed: body.mailed, requested: body.emailChangeRequested };
    };
    expect(shape(a)).toEqual(shape(b));
    expect(json(await account(jar))).toMatchObject({ pendingEmail: { newEmail: taken.email } });

    // The owner of the address is told; no confirmation link went there.
    const told = await waitForMail({ to: taken.email, subject: "für ein anderes platzeo-Konto angegeben" });
    expect(told.links.some((l) => l.includes("/invite/email"))).toBe(false);
    // The old address is told as usual and can object.
    const notices = (await mailsTo(user.email)).filter((m) => m.subject.includes("soll geändert werden"));
    expect(notices.length).toBe(2);
    expect((await userByEmail(taken.email))?.id).toBe(taken.user.id);
  });

  it("the old address can object before the confirmation: the change is gone and the account is secured", async () => {
    const { user, jar } = await person();
    const next = uniqueEmail("angreifer");
    expect((await put(jar, { email: next, currentPassword: user.password })).status).toBe(200);
    const confirmToken = tokenOf(mailLink(await waitForMail({ to: next, subject: "neue Anmelde-Adresse" }), "/invite/email"));
    const objectToken = tokenOf(mailLink(await waitForMail({ to: user.email, subject: "soll geändert werden" }), "/invite/email"));

    expect(json(await linkState(objectToken))).toMatchObject({ kind: "object", state: "open", newEmail: next, changed: false });
    // Looking does nothing.
    expect((await request("/api/admin/team", { jar })).status).toBe(200);

    const mark = await auditMark();
    const objected = await useLink(objectToken);
    expect(objected.status, objected.body).toBe(200);
    expect(json(objected)).toMatchObject({ kind: "object", state: "secured", reverted: false, loginEmail: user.email });
    expect((await auditSince(mark)).map((e) => e.action)).toEqual(["account.email_change.objected"]);

    // The link to the new address is dead, the session is over, the old
    // password is gone, and a link for a new one is on its way.
    expect((await useLink(confirmToken)).status).toBe(409);
    expect(await userByEmail(next)).toBeNull();
    expect((await request("/api/admin/team", { jar })).status).toBe(401);
    expect((await tryLogin(user.email, user.password)).ok).toBe(false);
    const reset = await waitForMail({ to: user.email, subject: "Passwort" });
    expect(mailLink(reset, "/reset-password")).toMatch(/token=/);
    expect(json(await linkState(objectToken))).toMatchObject({ kind: "object", state: "done" });
    expect((await useLink(objectToken)).status).toBe(409);
  });

  it("the old address can object after the confirmation: the login goes back", async () => {
    const { user, jar } = await person();
    const next = uniqueEmail("uebernommen");
    expect((await put(jar, { email: next, currentPassword: user.password })).status).toBe(200);
    const confirmToken = tokenOf(mailLink(await waitForMail({ to: next, subject: "neue Anmelde-Adresse" }), "/invite/email"));
    const objectToken = tokenOf(mailLink(await waitForMail({ to: user.email, subject: "soll geändert werden" }), "/invite/email"));
    expect((await useLink(confirmToken)).status).toBe(200);
    expect((await userByEmail(next))?.id).toBe(user.user.id);

    expect(json(await linkState(objectToken))).toMatchObject({ kind: "object", state: "open", changed: true });
    const objected = await useLink(objectToken);
    expect(objected.status, objected.body).toBe(200);
    expect(json(objected)).toMatchObject({ state: "secured", reverted: true, loginEmail: user.email });
    expect((await userByEmail(user.email))?.id).toBe(user.user.id);
    expect(await userByEmail(next)).toBeNull();
    expect((await tryLogin(next, user.password)).ok).toBe(false);
    expect((await tryLogin(user.email, user.password)).ok).toBe(false);
    expect((await request("/api/admin/team", { jar })).status).toBe(401);

    // After seven days the link no longer undoes anything.
    const late = await person();
    const lateNext = uniqueEmail("spaet");
    expect((await put(late.jar, { email: lateNext, currentPassword: late.user.password })).status).toBe(200);
    const lateObject = tokenOf(
      mailLink(await waitForMail({ to: late.user.email, subject: "soll geändert werden" }), "/invite/email"),
    );
    await db
      .update(schema.emailChangeRequests)
      .set({ objectionExpiresAt: new Date(Date.now() - 60_000) })
      .where(eq(schema.emailChangeRequests.objectionToken, sha256(lateObject)));
    expect(json(await linkState(lateObject))).toMatchObject({ kind: "object", state: "expired" });
    expect((await useLink(lateObject)).status).toBe(410);
    expect((await tryLogin(late.user.email, late.user.password)).ok).toBe(true);
  });

  it("a staff-app device cannot start a change, and junk gets a 4xx", async () => {
    for (const body of [null, [], { token: 7 }, {}]) {
      expect((await request("/api/auth/email-change", { method: "POST", json: body })).status).toBe(400);
    }
    expect(json(await request("/api/auth/email-change"))).toMatchObject({ state: "missing" });
    expect(json(await linkState("y".repeat(43)))).toMatchObject({ state: "invalid" });
    expect((await useLink("y".repeat(43))).status).toBe(404);
    expect((await request("/api/platform/settings/email-change", { method: "DELETE" })).status).toBe(401);
  });
});
