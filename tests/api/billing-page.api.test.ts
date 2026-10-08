/**
 * What the billing page reads: the status route per role, the invoices route
 * per role and without a Stripe key, and the invoice list against the fake
 * Stripe client (tests/helpers/fake-stripe.ts). No network, no key.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { login } from "../helpers/auth";
import { createOrg, createOrgRestaurant, createTrialOrg, grantCredits, setUsage } from "../helpers/billing";
import { resetDb } from "../helpers/db";
import { createFakeStripe } from "../helpers/fake-stripe";
import { createPlatformAdmin, createUser } from "../helpers/fixtures";
import { request } from "../helpers/http";

// Loaded after ../helpers/billing has pointed the app code at the test database.
const { listInvoices } = await import("@/lib/billing/invoices");

const DAY_MS = 86_400_000;
const CHANGING_ROUTES = ["checkout", "pack", "plan", "plan/preview", "addon", "cancel", "reactivate", "portal", "sync"];

beforeAll(async () => {
  await resetDb();
});

describe("GET /api/billing/invoices", () => {
  it("is open to owners and accounting, closed to everyone else", async () => {
    const org = await createOrg({ plan: "starter" });
    const { restaurant } = await createOrgRestaurant(org.id);
    const expected = [
      ["restaurant_owner", 200],
      ["accountant", 200],
      ["manager", 403],
      ["host", 403],
      ["service", 403],
      ["viewer", 403],
    ] as const;
    for (const [role, status] of expected) {
      const member = await createUser({ role, restaurantId: restaurant.id });
      const jar = await login(member.email, member.password);
      const res = await request("/api/billing/invoices", { jar });
      expect(res.status, role).toBe(status);
      if (status === 200) {
        // The test server has no Stripe key: the route says so instead of failing.
        expect(res.json(), role).toEqual({ available: false, hasCustomer: false, invoices: [], hasMore: false });
      } else {
        expect(res.json(), role).toMatchObject({ code: "FORBIDDEN" });
      }
    }
    expect((await request("/api/billing/invoices")).status).toBe(401);

    // A platform admin who has not entered a restaurant has no billing page.
    const admin = await createPlatformAdmin();
    const adminRes = await request("/api/billing/invoices", { jar: await login(admin.email, admin.password) });
    expect(adminRes.status).toBe(403);
  });

  it("resolves to the organisation of the caller's own restaurant", async () => {
    const a = await createOrg({ plan: "starter" });
    const b = await createTrialOrg(new Date(Date.now() + 5 * DAY_MS));
    const ra = await createOrgRestaurant(a.id);
    const rb = await createOrgRestaurant(b.id);
    const ownerA = await createUser({ role: "restaurant_owner", restaurantId: ra.restaurant.id });
    const ownerB = await createUser({ role: "restaurant_owner", restaurantId: rb.restaurant.id });
    type Status = { organisation: { id: string }; status: string };
    const statusA = (await request("/api/billing/status", { jar: await login(ownerA.email, ownerA.password) })).json<Status>();
    const statusB = (await request("/api/billing/status", { jar: await login(ownerB.email, ownerB.password) })).json<Status>();
    expect(statusA).toMatchObject({ organisation: { id: a.id }, status: "active" });
    expect(statusB).toMatchObject({ organisation: { id: b.id }, status: "trialing" });
  });
});

describe("GET /api/billing/status for the billing page", () => {
  it("gives accounting the full overview, read-only", async () => {
    const org = await createOrg({ plan: "starter" });
    const { restaurant } = await createOrgRestaurant(org.id);
    await setUsage(org.id, { used: 50, packUsed: 12 });
    await grantCredits(org.id, 50);
    const accountant = await createUser({ role: "accountant", restaurantId: restaurant.id });
    const jar = await login(accountant.email, accountant.password);
    const res = await request("/api/billing/status", { jar });
    expect(res.status).toBe(200);
    expect(res.json()).toMatchObject({
      canManage: false,
      plan: { id: "starter", priceCents: 800 },
      usage: { phase: "pack", used: 50, quota: 50, packCredits: 50, packUsed: 12 },
      credits: { balance: 50 },
      paymentsAvailable: false,
    });
    // Reading is all: every changing route refuses.
    for (const route of CHANGING_ROUTES) {
      const denied = await request(`/api/billing/${route}`, {
        jar,
        json: { plan: "pro", quantity: 1, addon: "loyalty", enabled: true },
      });
      expect(denied.status, route).toBe(403);
    }
    const put = await request("/api/billing/plan", { jar, method: "PUT", json: { keepRestaurantIds: [] } });
    expect(put.status).toBe(403);
  });

  it("stores which restaurants stay online for a pending downgrade, without Stripe", async () => {
    const org = await createOrg({
      plan: "pro",
      pendingPlan: "starter",
      pendingPlanFrom: new Date(Date.now() + 6 * DAY_MS),
      currentPeriodEnd: new Date(Date.now() + 6 * DAY_MS),
    });
    const first = await createOrgRestaurant(org.id);
    const second = await createOrgRestaurant(org.id);
    const foreign = await createOrgRestaurant((await createOrg()).id);
    const owner = await createUser({ role: "restaurant_owner", restaurantId: first.restaurant.id });
    const jar = await login(owner.email, owner.password);
    type Status = { pendingPlan: { id: string } | null; restaurants: { id: string; keepOnDowngrade: boolean }[] };

    const before = (await request("/api/billing/status", { jar })).json<Status>();
    expect(before.pendingPlan).toMatchObject({ id: "starter" });
    expect(before.restaurants.map((r) => r.keepOnDowngrade)).toEqual([false, false]);

    // A restaurant of another organisation in the list is dropped.
    const put = await request("/api/billing/plan", {
      jar,
      method: "PUT",
      json: { keepRestaurantIds: [second.restaurant.id, foreign.restaurant.id] },
    });
    expect(put.status).toBe(200);
    expect(put.json()).toEqual({ keepRestaurantIds: [second.restaurant.id] });

    const after = (await request("/api/billing/status", { jar })).json<Status>();
    expect(after.restaurants.find((r) => r.id === second.restaurant.id)?.keepOnDowngrade).toBe(true);
    expect(after.restaurants.find((r) => r.id === first.restaurant.id)?.keepOnDowngrade).toBe(false);

    expect((await request("/api/billing/plan", { jar, method: "PUT", json: {} })).status).toBe(400);
  });

  it("refuses a downgrade choice when no downgrade is pending (S2PB-02)", async () => {
    const org = await createOrg({ plan: "pro" });
    const first = await createOrgRestaurant(org.id);
    const owner = await createUser({ role: "restaurant_owner", restaurantId: first.restaurant.id });
    const jar = await login(owner.email, owner.password);
    const put = await request("/api/billing/plan", { jar, method: "PUT", json: { keepRestaurantIds: [first.restaurant.id] } });
    expect(put.status).toBe(409);
    expect(put.json<{ code: string }>()).toMatchObject({ code: "no_pending_downgrade" });
    const status = (await request("/api/billing/status", { jar })).json<{ restaurants: { keepOnDowngrade: boolean }[] }>();
    expect(status.restaurants.map((r) => r.keepOnDowngrade)).toEqual([false]);
  });
});

describe("the invoice list (fake Stripe client)", () => {
  const invoice = (overrides: Record<string, unknown>) => ({
    id: "in_test_1",
    object: "invoice" as const,
    number: "PLZ-0001",
    created: Math.floor(Date.UTC(2026, 8, 14, 10) / 1000),
    status: "paid" as const,
    total: 800,
    amount_due: 800,
    amount_remaining: 0,
    currency: "eur",
    hosted_invoice_url: "https://invoice.stripe.com/i/acct_test/in_test_1",
    invoice_pdf: "https://pay.stripe.com/invoice/acct_test/in_test_1/pdf",
    ...overrides,
  });

  it("asks Stripe for the invoices of the organisation's customer and maps them", async () => {
    const org = await createOrg({ plan: "starter" });
    const fake = createFakeStripe();
    fake.invoices = [
      invoice({ id: "in_open", number: "PLZ-0003", status: "open", total: 2800, amount_remaining: 2800 }),
      invoice({ id: "in_draft", number: null, status: "draft" }),
      invoice({ id: "in_paid", number: "PLZ-0002" }),
      invoice({ id: "in_void", number: "PLZ-0001", status: "void" }),
    ] as never;
    fake.invoicesHaveMore = true;

    const list = await listInvoices(fake.client, { orgId: org.id });
    expect(fake.callsTo("invoices.list")).toHaveLength(1);
    expect(fake.callsTo("invoices.list")[0].args[0]).toEqual({ customer: org.stripeCustomerId, limit: 12 });
    expect(list.hasCustomer).toBe(true);
    expect(list.hasMore).toBe(true);
    // Drafts are not invoices yet.
    expect(list.invoices.map((i) => i.id)).toEqual(["in_open", "in_paid", "in_void"]);
    expect(list.invoices[0]).toEqual({
      id: "in_open",
      number: "PLZ-0003",
      createdAt: "2026-09-14T10:00:00.000Z",
      status: "open",
      totalCents: 2800,
      amountDueCents: 2800,
      currency: "eur",
      hostedUrl: "https://invoice.stripe.com/i/acct_test/in_test_1",
      pdfUrl: "https://pay.stripe.com/invoice/acct_test/in_test_1/pdf",
    });
    expect(list.invoices[1]).toMatchObject({ status: "paid", amountDueCents: 0 });
  });

  it("passes on links to Stripe over https only", async () => {
    const org = await createOrg({ plan: "starter" });
    const fake = createFakeStripe();
    fake.invoices = [
      invoice({ hosted_invoice_url: "javascript:alert(1)", invoice_pdf: "http://pay.stripe.com/x.pdf" }),
      invoice({ id: "in_2", hosted_invoice_url: "https://stripe.com.evil.example/i", invoice_pdf: null }),
    ] as never;
    const list = await listInvoices(fake.client, { orgId: org.id });
    expect(list.invoices.map((i) => [i.hostedUrl, i.pdfUrl])).toEqual([
      [null, null],
      [null, null],
    ]);
  });

  it("does not ask Stripe when the organisation has no customer there", async () => {
    const org = await createTrialOrg(new Date(Date.now() + 5 * DAY_MS));
    const fake = createFakeStripe();
    expect(await listInvoices(fake.client, { orgId: org.id })).toEqual({
      hasCustomer: false,
      invoices: [],
      hasMore: false,
    });
    expect(fake.calls).toEqual([]);
  });

  it("refuses an unknown organisation", async () => {
    const fake = createFakeStripe();
    await expect(
      listInvoices(fake.client, { orgId: "00000000-0000-4000-8000-00000000dead" }),
    ).rejects.toMatchObject({ code: "org_not_found", status: 404 });
    expect(fake.calls).toEqual([]);
  });
});
