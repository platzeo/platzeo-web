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
import { uniqueEmail, uniqueSlug } from "../helpers/env";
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

  it("refuses a second change while one waits, and an expired link does nothing", async () => {
    const { user, jar } = await person();
    const first = uniqueEmail("erste");
    const second = uniqueEmail("zweite");
    expect((await put(jar, { email: first, currentPassword: user.password })).status).toBe(200);
    const refused = await put(jar, { email: second, currentPassword: user.password, firstName: "Petra" });
    expect(refused.status, refused.body).toBe(409);
    expect(json(refused)).toMatchObject({ code: "EMAIL_CHANGE_PENDING", pendingEmail: { newEmail: first } });
    // Nothing of the refused request was saved or sent.
    expect(json(await account(jar))).toMatchObject({ firstName: "Paula", email: user.email, pendingEmail: { newEmail: first } });
    await expectNoMail(second, 500);
    const firstToken = tokenOf(mailLink(await waitForMail({ to: first, subject: "neue Anmelde-Adresse" }), "/invite/email"));

    await db
      .update(schema.emailChangeRequests)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(schema.emailChangeRequests.confirmToken, sha256(firstToken)));
    expect(json(await linkState(firstToken))).toMatchObject({ kind: "confirm", state: "expired" });
    expect((await useLink(firstToken)).status).toBe(410);
    expect((await userByEmail(user.email))?.id).toBe(user.user.id);
    expect(json(await account(jar))).toMatchObject({ pendingEmail: null });
    // A change whose link ran out does not block the next one.
    expect((await put(jar, { email: second, currentPassword: user.password })).status).toBe(200);
    expect(json(await account(jar))).toMatchObject({ pendingEmail: { newEmail: second } });
  });

  it("sends the mails of a waiting change again; the earlier links stop working", async () => {
    const { user, jar } = await person();
    const next = uniqueEmail("nochmal");
    const resend = () => request("/api/platform/settings/email-change", { method: "POST", jar });
    expect((await resend()).status).toBe(404);
    expect((await put(jar, { email: next, currentPassword: user.password })).status).toBe(200);
    const firstMail = await waitForMail({ to: next, subject: "neue Anmelde-Adresse" });
    const firstToken = tokenOf(mailLink(firstMail, "/invite/email"));

    const again = await resend();
    expect(again.status, again.body).toBe(200);
    expect(json(again)).toMatchObject({ mailed: true, pendingEmail: { newEmail: next } });
    let tokens: string[] = [];
    for (let i = 0; i < 40 && tokens.length < 2; i++) {
      tokens = (await mailsTo(next))
        .filter((m) => m.subject.includes("neue Anmelde-Adresse"))
        .map((m) => tokenOf(mailLink(m, "/invite/email")));
      if (tokens.length < 2) await new Promise((r) => setTimeout(r, 250));
    }
    expect(tokens.length).toBe(2);
    const secondToken = tokens.find((t) => t !== firstToken)!;
    expect(json(await linkState(firstToken))).toMatchObject({ state: "invalid" });
    expect((await useLink(secondToken)).status).toBe(200);
    expect((await userByEmail(next))?.id).toBe(user.user.id);
    expect((await request("/api/platform/settings/email-change", { method: "POST" })).status).toBe(401);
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

  // V2M-A2: whoever knows the password can change the address twice; the
  // link sent to the address the account had first must still win.
  async function changedTwice() {
    // Not `useLink` in here: the hooks lint rule takes that name for a React hook.
    const press = (token: string) => request("/api/auth/email-change", { method: "POST", json: { token } });
    const { user, jar } = await person();
    const x1 = uniqueEmail("zwischen");
    const x2 = uniqueEmail("ende");
    expect((await put(jar, { email: x1, currentPassword: user.password })).status).toBe(200);
    const confirm1 = tokenOf(mailLink(await waitForMail({ to: x1, subject: "neue Anmelde-Adresse" }), "/invite/email"));
    const object1 = tokenOf(mailLink(await waitForMail({ to: user.email, subject: "soll geändert werden" }), "/invite/email"));
    expect((await press(confirm1)).status).toBe(200);
    // Same session, same password: the second change.
    expect((await put(jar, { email: x2, currentPassword: user.password })).status).toBe(200);
    const confirm2 = tokenOf(mailLink(await waitForMail({ to: x2, subject: "neue Anmelde-Adresse" }), "/invite/email"));
    const object2 = tokenOf(mailLink(await waitForMail({ to: x1, subject: "soll geändert werden" }), "/invite/email"));
    expect((await press(confirm2)).status).toBe(200);
    expect((await userByEmail(x2))?.id).toBe(user.user.id);
    return { user, jar, x1, x2, object1, object2 };
  }

  it("after two changes in a row the link to the original address still wins", async () => {
    const { user, jar, x1, x2, object1, object2 } = await changedTwice();
    expect(json(await linkState(object1))).toMatchObject({
      kind: "object",
      state: "open",
      oldEmail: user.email,
      changed: true,
      changedAgain: true,
    });

    const mark = await auditMark();
    const objected = await useLink(object1);
    expect(objected.status, objected.body).toBe(200);
    expect(json(objected)).toMatchObject({ kind: "object", state: "secured", reverted: true, loginEmail: user.email });
    expect((await auditSince(mark)).map((e) => e.action)).toEqual(["account.email_change.objected"]);

    // The original address is the login again, both later addresses are
    // free, every session is over, the password is dead everywhere, and the
    // link for a new one went to the restored address only.
    expect((await userByEmail(user.email))?.id).toBe(user.user.id);
    expect(await userByEmail(x1)).toBeNull();
    expect(await userByEmail(x2)).toBeNull();
    expect((await request("/api/admin/team", { jar })).status).toBe(401);
    for (const address of [user.email, x1, x2]) {
      expect((await tryLogin(address, user.password)).ok, address).toBe(false);
    }
    const reset = await waitForMail({ to: user.email, subject: "Passwort" });
    expect(mailLink(reset, "/reset-password")).toMatch(/token=/);
    expect((await mailsTo(x1)).some((m) => m.subject.includes("Passwort"))).toBe(false);
    expect((await mailsTo(x2)).some((m) => m.subject.includes("Passwort"))).toBe(false);

    // The link of the second change (it went to the address in between) is
    // dead with it: it must not take the account back.
    expect(json(await linkState(object2))).toMatchObject({ kind: "object", state: "done" });
    expect((await useLink(object2)).status).toBe(409);
    expect((await userByEmail(user.email))?.id).toBe(user.user.id);
    // Used once: the page says so and nothing more changes.
    expect(json(await linkState(object1))).toMatchObject({ kind: "object", state: "done" });
    expect((await useLink(object1)).status).toBe(409);
  });

  it("the other order: the second change is undone first, the original address can still take the account back", async () => {
    const { user, x1, x2, object1, object2 } = await changedTwice();

    const undone = await useLink(object2);
    expect(undone.status, undone.body).toBe(200);
    expect(json(undone)).toMatchObject({ state: "secured", reverted: true, loginEmail: x1 });
    expect((await userByEmail(x1))?.id).toBe(user.user.id);
    expect(await userByEmail(x2)).toBeNull();

    expect(json(await linkState(object1))).toMatchObject({ kind: "object", state: "open", changed: true, changedAgain: false });
    const original = await useLink(object1);
    expect(original.status, original.body).toBe(200);
    expect(json(original)).toMatchObject({ state: "secured", reverted: true, loginEmail: user.email });
    expect((await userByEmail(user.email))?.id).toBe(user.user.id);
    expect(await userByEmail(x1)).toBeNull();
    expect((await tryLogin(user.email, user.password)).ok).toBe(false);
  });

  it("a change that was cancelled can still be objected to, and a later change goes with it", async () => {
    const { user, jar } = await person();
    const x1 = uniqueEmail("abgebrochen");
    const x2 = uniqueEmail("danach");
    expect((await put(jar, { email: x1, currentPassword: user.password })).status).toBe(200);
    const object1 = tokenOf(mailLink(await waitForMail({ to: user.email, subject: "soll geändert werden" }), "/invite/email"));
    expect((await request("/api/platform/settings/email-change", { method: "DELETE", jar })).status).toBe(200);
    expect((await put(jar, { email: x2, currentPassword: user.password })).status).toBe(200);
    const confirm2 = tokenOf(mailLink(await waitForMail({ to: x2, subject: "neue Anmelde-Adresse" }), "/invite/email"));
    expect((await useLink(confirm2)).status).toBe(200);
    expect((await userByEmail(x2))?.id).toBe(user.user.id);

    expect(json(await linkState(object1))).toMatchObject({ kind: "object", state: "open", changed: true, changedAgain: true });
    const objected = await useLink(object1);
    expect(objected.status, objected.body).toBe(200);
    expect(json(objected)).toMatchObject({ state: "secured", reverted: true, loginEmail: user.email });
    expect((await userByEmail(user.email))?.id).toBe(user.user.id);
    expect(await userByEmail(x2)).toBeNull();
    expect((await request("/api/admin/team", { jar })).status).toBe(401);
    expect((await tryLogin(x2, user.password)).ok).toBe(false);
  });

  it("an address an account moved away from cannot be taken by another account while the way back is open", async () => {
    const { user, jar } = await person();
    const next = uniqueEmail("umzug");
    expect((await put(jar, { email: next, currentPassword: user.password })).status).toBe(200);
    const confirmToken = tokenOf(mailLink(await waitForMail({ to: next, subject: "neue Anmelde-Adresse" }), "/invite/email"));
    const objectToken = tokenOf(mailLink(await waitForMail({ to: user.email, subject: "soll geändert werden" }), "/invite/email"));
    expect((await useLink(confirmToken)).status).toBe(200);

    // Somebody else asks for the address that just became free: same answer
    // as for any address, no confirmation link, the address is told.
    const other = await person();
    const asked = await put(other.jar, { email: user.email, currentPassword: other.user.password });
    expect(asked.status, asked.body).toBe(200);
    const told = await waitForMail({ to: user.email, subject: "für ein anderes platzeo-Konto angegeben" });
    expect(told.links.some((l) => l.includes("/invite/email"))).toBe(false);
    expect(await userByEmail(user.email)).toBeNull();

    expect((await useLink(objectToken)).status).toBe(200);
    expect((await userByEmail(user.email))?.id).toBe(user.user.id);
  });

  // V2M-A3: the platform page changes nobody's login address directly.
  it("an organisation owner starts the same confirmed change for a member and learns nothing about other accounts", async () => {
    const { user } = await person();
    forgetLogins();
    const owner = await login(world.orgOwner.email, world.orgOwner.password);
    const change = (email: string) =>
      request(`/api/platform/users/${user.user.id}`, { method: "PUT", jar: owner, json: { email } });

    // An address of an unrelated organisation and a free one answer alike.
    const taken = await change(world.foreignOwner.email);
    expect(taken.status, taken.body).toBe(200);
    const own = await login(user.email, user.password);
    expect((await request("/api/platform/settings/email-change", { method: "DELETE", jar: own })).status).toBe(200);
    const next = uniqueEmail("vom-inhaber");
    const mark = await auditMark();
    const free = await change(next);
    expect(free.status, free.body).toBe(200);
    const shape = (res: TestResponse) => {
      const body = json<Record<string, unknown>>(res);
      return { keys: Object.keys(body).sort(), email: body.email, requested: body.emailChangeRequested, mailed: body.mailed };
    };
    expect(shape(taken)).toEqual(shape(free));
    expect(json(free)).toMatchObject({ email: user.email, emailChangeRequested: true, pendingEmail: { newEmail: next } });
    expect((await auditSince(mark)).map((e) => e.action)).toContain("account.email_change.requested");
    expect((await userByEmail(world.foreignOwner.email))?.id).toBe(world.foreignOwner.user.id);

    // Nothing changed; both addresses got their mail, naming who asked.
    expect((await userByEmail(user.email))?.id).toBe(user.user.id);
    expect(await userByEmail(next)).toBeNull();
    expect((await tryLogin(user.email, user.password)).ok).toBe(true);
    const confirmMail = await waitForMail({ to: next, subject: "neue Anmelde-Adresse" });
    expect(confirmMail.html).toContain(world.orgOwner.user.firstName);
    const notices = (await mailsTo(user.email)).filter((m) => m.subject.includes("soll geändert werden"));
    expect(notices.length).toBe(2);
    // A second change while one waits is refused here too.
    expect((await change(uniqueEmail("noch-eine"))).status).toBe(409);
    const detail = await request(`/api/platform/users/${user.user.id}`, { jar: owner });
    expect(json(detail)).toMatchObject({ email: user.email, pendingEmail: { newEmail: next } });

    // FA-1 / S2PA-4: whoever manages the account withdraws the waiting
    // change (a mistyped address would otherwise block a correction for a
    // day). Nobody outside the organisation can.
    const withdraw = (jar?: CookieJar) =>
      request(`/api/platform/users/${user.user.id}/email`, { method: "DELETE", jar });
    expect((await withdraw()).status).toBe(401);
    const otherOwner = await createUser({ role: "org_owner", orgId: world.orgB.id });
    forgetLogins();
    const stranger = await login(otherOwner.email, otherOwner.password);
    expect((await withdraw(stranger)).status).toBe(404);
    expect((await withdraw(own)).status).toBe(403);
    expect(json(await request(`/api/platform/users/${user.user.id}`, { jar: owner }))).toMatchObject({
      pendingEmail: { newEmail: next },
    });
    const cancelMark = await auditMark();
    const withdrawn = await withdraw(owner);
    expect(withdrawn.status, withdrawn.body).toBe(200);
    expect(json(withdrawn)).toMatchObject({ success: true, pendingEmail: null });
    const cancelEntries = await auditSince(cancelMark);
    expect(cancelEntries.map((e) => e.action)).toEqual(["account.email_change.cancelled"]);
    expect(secretsIn(cancelEntries, [next])).toEqual([]);
    expect(json(await request(`/api/platform/users/${user.user.id}`, { jar: owner })).pendingEmail).toBeNull();
    // The link that went to the withdrawn address is dead; nothing waits.
    const oldToken = tokenOf(mailLink(confirmMail, "/invite/email"));
    expect(json(await linkState(oldToken))).toMatchObject({ kind: "confirm", state: "cancelled" });
    expect((await useLink(oldToken)).status).not.toBe(200);
    expect(await userByEmail(next)).toBeNull();
    const again = await withdraw(owner);
    expect(again.status).toBe(404);
    expect(json(again).error).toMatch(/wartet keine/);
    expect((await request(`/api/platform/users/not-an-id/email`, { method: "DELETE", jar: owner })).status).toBe(404);

    // Now the corrected address goes through.
    const corrected = uniqueEmail("korrigiert");
    const second = await change(corrected);
    expect(second.status, second.body).toBe(200);
    expect(json(second)).toMatchObject({ email: user.email, pendingEmail: { newEmail: corrected } });
    const correctedMail = await waitForMail({ to: corrected, subject: "neue Anmelde-Adresse" });

    // Only the confirmation of the person makes it the login.
    expect((await useLink(tokenOf(mailLink(correctedMail, "/invite/email")))).status).toBe(200);
    expect((await userByEmail(corrected))?.id).toBe(user.user.id);
    expect(await userByEmail(next)).toBeNull();

    // The own address cannot be changed on this route (no password is asked
    // here): an organisation owner does not manage their own account there.
    const self = await request(`/api/platform/users/${world.orgOwner.user.id}`, {
      method: "PUT",
      jar: owner,
      json: { email: uniqueEmail("selbst") },
    });
    expect(self.status).toBe(403);
    expect((await userByEmail(world.orgOwner.email))?.id).toBe(world.orgOwner.user.id);
  });

  // FA-2: every way to create an account treats the held address as taken.
  it("an address that is kept for the way back gets no new account by sign-up, invitation or the platform", async () => {
    const { user, jar } = await person();
    const next = uniqueEmail("weggezogen");
    expect((await put(jar, { email: next, currentPassword: user.password })).status).toBe(200);
    const confirmToken = tokenOf(mailLink(await waitForMail({ to: next, subject: "neue Anmelde-Adresse" }), "/invite/email"));
    const objectToken = tokenOf(mailLink(await waitForMail({ to: user.email, subject: "soll geändert werden" }), "/invite/email"));
    expect((await useLink(confirmToken)).status).toBe(200);
    expect(await userByEmail(user.email)).toBeNull();

    // Sign-up: refused, nothing created. Nobody can sign in with the held
    // address, so the answer does not send its holder to the login (S2CC-4).
    const slug = uniqueSlug("gehalten");
    const signup = await request("/api/signup", {
      json: {
        firstName: "Fremd",
        lastName: "Person",
        email: user.email,
        password: "Fremdes-Passwort-2026",
        restaurantName: "Zum gehaltenen Platz",
        slug,
      },
    });
    expect(signup.status, signup.body).toBe(409);
    expect(json(signup)).toMatchObject({
      error: "email_unavailable",
      message:
        "Mit dieser E-Mail-Adresse lässt sich im Moment kein Konto anlegen. Bitte versuchen Sie es später noch einmal oder verwenden Sie eine andere Adresse.",
      errors: { email: expect.stringContaining("im Moment kein Konto anlegen") },
    });
    expect(signup.body).not.toContain("anmelden");
    expect(signup.body).not.toContain("bereits ein Konto");
    expect(await userByEmail(user.email)).toBeNull();
    expect(await db.select().from(schema.restaurants).where(eq(schema.restaurants.slug, slug))).toEqual([]);

    // A team invitation can be sent (it tells nothing), but setting a
    // password does not create the account; the invitation stays open.
    forgetLogins();
    const teamOwner = await login(world.members.restaurant_owner.email, world.members.restaurant_owner.password);
    const sent = await request("/api/admin/team", {
      jar: teamOwner,
      json: { firstName: "Ina", lastName: "Eingeladen", email: user.email, role: "host" },
    });
    expect(sent.status, sent.body).toBe(201);
    const inviteToken = tokenOf(mailLink(await waitForMail({ to: user.email, subject: "Einladung ins Team" }), "/invite/team"));
    const accept = () =>
      request("/api/auth/team-invitation", {
        method: "POST",
        json: { token: inviteToken, action: "accept", password: "Ein-gutes-Passwort-2026" },
      });
    const refused = await accept();
    expect(refused.status, refused.body).toBe(409);
    expect(json(refused)).toMatchObject({ code: "ADDRESS_HELD" });
    expect(await userByEmail(user.email)).toBeNull();
    expect(json(await request(`/api/auth/team-invitation?token=${encodeURIComponent(inviteToken)}`))).toMatchObject({
      state: "pending",
    });

    // Platform staff: an account with a role above the restaurants, and the
    // owner of a new restaurant.
    const admin = await login(world.platformAdmin.email, world.platformAdmin.password);
    const invited = await request("/api/platform/users/invite", {
      jar: admin,
      json: { firstName: "Fremd", lastName: "Person", email: user.email, accountRole: "platform_support" },
    });
    expect(invited.status, invited.body).toBe(409);
    expect(json(invited)).toMatchObject({ code: "EMAIL_TAKEN" });
    const restaurantSlug = uniqueSlug("gehalten-p");
    const restaurant = await request("/api/platform/restaurants", {
      jar: admin,
      json: { name: "Gehaltener Platz", slug: restaurantSlug, ownerEmail: user.email },
    });
    expect(restaurant.status, restaurant.body).toBe(409);
    expect(json<{ errors: Record<string, string> }>(restaurant).errors.ownerEmail).toMatch(/sieben Tage/);
    expect(await db.select().from(schema.restaurants).where(eq(schema.restaurants.slug, restaurantSlug))).toEqual([]);
    expect(await userByEmail(user.email)).toBeNull();

    // So the way back still works.
    expect((await useLink(objectToken)).status).toBe(200);
    expect((await userByEmail(user.email))?.id).toBe(user.user.id);
    expect(await userByEmail(next)).toBeNull();
    // And the invitation now belongs to an address with an account.
    expect((await accept()).status).toBe(401);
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
