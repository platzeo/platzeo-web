/**
 * "Mit Google fortfahren" for an account with a two-factor login. The test
 * server has no Google client, so the callbacks of lib/auth.ts are called
 * directly with what Google would answer.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb } from "../helpers/fake-db";

const mocks = vi.hoisted(() => ({
  config: null as null | {
    callbacks: {
      signIn: (input: unknown) => Promise<unknown>;
      redirect: (input: { url: string; baseUrl: string }) => Promise<string>;
      jwt: (input: unknown) => Promise<{ secondStep?: boolean } | null>;
    };
  },
  twoFactor: true,
  issueChallenge: vi.fn(async () => {}),
  cookies: {} as Record<string, string>,
}));
const fake = fakeDb();

vi.mock("next-auth", () => ({
  default: (config: never) => {
    mocks.config = config;
    return { handlers: {}, signIn: vi.fn(), signOut: vi.fn(), auth: vi.fn(), unstable_update: vi.fn() };
  },
  CredentialsSignin: class extends Error {
    code = "credentials";
  },
}));
vi.mock("next-auth/providers/credentials", () => ({ default: (options: unknown) => options }));
vi.mock("next-auth/providers/google", () => ({ default: {} }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (mocks.cookies[name] ? { name, value: mocks.cookies[name] } : undefined),
  }),
}));
vi.mock("@/lib/db", () => ({ db: fake.db }));
vi.mock("@/lib/events/record", () => ({ recordEvent: vi.fn(async () => {}) }));
vi.mock("@/lib/sign-in-links", () => ({
  markEmailVerified: vi.fn(async () => {}),
  consumeLoginCode: vi.fn(),
  consumeLoginTicket: vi.fn(),
}));
vi.mock("@/lib/two-factor/store", () => ({
  hasTwoFactor: async () => mocks.twoFactor,
  checkTwoFactorCode: vi.fn(),
  twoFactorAttempt: vi.fn(),
}));
vi.mock("@/lib/two-factor/challenge", () => ({
  issueChallenge: mocks.issueChallenge,
  openChallenge: vi.fn(),
  closeChallenge: vi.fn(),
}));

const account = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "wirtin@haus.example",
  firstName: "Ida",
  lastName: "Wirt",
  role: "org_owner",
  orgId: null,
  sessionVersion: 0,
};
const google = { account: { provider: "google" }, profile: { email: account.email, email_verified: true } };

beforeAll(async () => {
  await import("@/lib/auth");
});
beforeEach(() => {
  mocks.issueChallenge.mockClear();
  mocks.cookies = {};
});

describe("signing in with Google", () => {
  it("leads to the second step, keeps the target and gives no session", async () => {
    mocks.twoFactor = true;
    mocks.cookies["authjs.callback-url"] = "/admin/tables?x=1";
    fake.answer([account]);
    expect(await mocks.config!.callbacks.signIn(google)).toBe("/login?step=code&callbackUrl=%2Fadmin%2Ftables%3Fx%3D1");
    expect(mocks.issueChallenge).toHaveBeenCalledWith(account.id);

    fake.answer([account]);
    const token = await mocks.config!.callbacks.jwt({ token: {}, user: { email: account.email }, ...google });
    expect(token).toBeNull();
  });

  it("returns to our own hosts only, the OAuth host included", async () => {
    const baseUrl = "https://www.platzeo.de";
    const go = (url: string) => mocks.config!.callbacks.redirect({ url, baseUrl });
    const connect = "https://oauth.platzeo.de/api/oauth/authorize?client_id=x";
    expect(await go(connect)).toBe(connect);
    expect(await go("/signup?google=1")).toBe(`${baseUrl}/signup?google=1`);
    for (const url of ["https://evil.example/x", "//evil.example", "https://haus.platzeo.de/", "javascript:alert(1)"]) {
      expect(await go(url)).not.toMatch(/evil|haus|javascript/);
    }
  });

  it("goes straight in without a two-factor login", async () => {
    mocks.twoFactor = false;
    fake.answer([account]);
    expect(await mocks.config!.callbacks.signIn(google)).toBe(true);
    expect(mocks.issueChallenge).not.toHaveBeenCalled();
  });
});
