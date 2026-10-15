/**
 * BU-016: sign-ups and churn of the platform overview come from the billing
 * status log where it has them, and from the state now for the time before
 * the log began. Also: which cause a route's context writes.
 */
import { describe, expect, it, vi } from "vitest";

// The functions under test are pure; the module only imports the database.
vi.mock("@/lib/db", () => ({ db: {} }));

import { causeOf } from "@/lib/billing/status-log";
import { planOf } from "@/lib/billing/plans";
import { churnHistory, signupHistory, type StatusLogRow } from "@/lib/platform/overview";
import type { EventBy } from "@/lib/events/actor";

const LOG_SINCE = new Date("2026-10-15T08:00:00Z");

function org(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    name: `Org ${id}`,
    createdAt: "2026-08-01T10:00:00.000Z",
    plan: planOf("starter"),
    status: "active" as const,
    storedStatus: "active" as const,
    exempt: false,
    pausedAt: null as string | null,
    pausedReason: null,
    cancelAtPeriodEnd: false,
    hasLiveSubscription: true,
    currentPeriodEnd: null as string | null,
    ...overrides,
  };
}

function row(orgId: string, from: string | null, to: string, at: string, extra: Partial<StatusLogRow> = {}): StatusLogRow {
  return { orgId, fromStatus: from, toStatus: to, reason: null, cause: "signup", changedAt: new Date(at), ...extra };
}

const weeksFrom = (...starts: string[]) => starts.map((weekStart) => ({ weekStart, count: 0 }));

describe("sign-ups", () => {
  it("counts an organisation the log saw signing up, also after it was deleted", () => {
    const weeks = weeksFrom("2026-10-12", "2026-10-19");
    const list = signupHistory([], [row("gone", null, "trialing", "2026-10-20T09:00:00Z")], weeks);
    expect(weeks.map((w) => w.count)).toEqual([0, 1]);
    expect(list).toEqual([
      expect.objectContaining({ orgId: "gone", deleted: true, status: null, source: "log", name: "Gelöschte Organisation" }),
    ]);
  });

  it("counts an organisation without a creation row by its creation date, once", () => {
    const weeks = weeksFrom("2026-10-12", "2026-10-19");
    const list = signupHistory(
      [org("old", { createdAt: "2026-10-13T09:00:00.000Z" }), org("new", { createdAt: "2026-10-20T09:00:00.000Z" })],
      [
        // The backfill's starting row is no sign-up.
        row("old", null, "active", "2026-10-15T08:00:00Z", { cause: "backfill" }),
        row("new", null, "trialing", "2026-10-20T09:00:00Z"),
      ],
      weeks,
    );
    expect(weeks.map((w) => w.count)).toEqual([1, 1]);
    expect(list.map((s) => [s.orgId, s.source])).toEqual([
      ["new", "log"],
      ["old", "state"],
    ]);
  });
});

describe("churn", () => {
  it("keeps a trial that ran out although the organisation is on a trial again", () => {
    const rows = churnHistory(
      [org("back", { status: "trialing", storedStatus: "trialing" })],
      [row("back", "trialing", "paused", "2026-10-16T22:00:00Z", { cause: "cron", reason: "trial_expired" })],
      LOG_SINCE,
    );
    expect(rows).toEqual([expect.objectContaining({ orgId: "back", kind: "trial_expired", source: "log", month: "2026-10" })]);
  });

  it("counts each end of a deleted organisation, without a plan", () => {
    const rows = churnHistory(
      [],
      [row("gone", "active", "cancelled", "2026-10-16T10:00:00Z", { cause: "stripe", reason: "subscription_ended" })],
      LOG_SINCE,
    );
    expect(rows).toEqual([expect.objectContaining({ kind: "cancelled", deleted: true, plan: "", source: "log" })]);
  });

  it("before the log: the state now; after it: only the log, without counting one pause twice", () => {
    const rows = churnHistory(
      [
        // Paused before the log began: only the state knows it.
        org("before", { status: "paused", storedStatus: "paused", pausedReason: "payment_failed", pausedAt: "2026-09-02T10:00:00.000Z" }),
        // Ran out just before the log began, written by the next hourly run.
        org("edge", { status: "paused", storedStatus: "paused", pausedReason: "trial_expired", pausedAt: "2026-10-15T07:59:59.999Z" }),
        // Paused after the log began without a row: the log is the source, nothing counts.
        org("after", { status: "cancelled", storedStatus: "cancelled", pausedAt: "2026-10-16T10:00:00.000Z" }),
        // Applies now, but the hourly job has not written it yet.
        org("pending", { status: "paused", storedStatus: "trialing", pausedReason: "trial_expired", pausedAt: "2026-10-17T10:00:00.000Z" }),
        // Cancelled to the period end: nothing changed yet.
        org("scheduled", { cancelAtPeriodEnd: true, currentPeriodEnd: "2026-11-05T10:00:00.000Z" }),
        org("exempt", { exempt: true, status: "paused", storedStatus: "paused", pausedAt: "2026-09-02T10:00:00.000Z" }),
      ],
      [row("edge", "trialing", "paused", "2026-10-15T07:59:59.999Z", { cause: "cron", reason: "trial_expired" })],
      LOG_SINCE,
    );
    expect(rows.map((r) => [r.orgId, r.kind, r.source]).sort()).toEqual([
      ["before", "payment_failed", "state"],
      ["edge", "trial_expired", "log"],
      ["pending", "trial_expired", "state"],
      ["scheduled", "scheduled", "state"],
    ]);
  });

  it("a pause from before the log that ends after it counts once as the pause and once as the end", () => {
    const rows = churnHistory(
      [
        // Paused for a failed payment on 06.10., ended by Stripe on 20.10.: the end keeps `paused_at`.
        org("ended", {
          status: "cancelled",
          storedStatus: "cancelled",
          pausedReason: "subscription_ended",
          pausedAt: "2026-10-06T07:00:00.000Z",
        }),
        // Overdue since before the log, paused on 10.10. without the hourly job writing it, ended on 21.10.
        org("overdue", {
          status: "cancelled",
          storedStatus: "cancelled",
          pausedReason: "subscription_ended",
          pausedAt: "2026-10-10T07:00:00.000Z",
        }),
      ],
      [
        row("ended", null, "paused", "2026-10-15T08:00:00Z", { cause: "backfill", reason: "payment_failed" }),
        row("overdue", null, "past_due", "2026-10-15T08:00:00Z", { cause: "backfill" }),
        row("ended", "paused", "cancelled", "2026-10-20T10:00:00Z", { cause: "stripe", reason: "subscription_ended" }),
        row("overdue", "past_due", "cancelled", "2026-10-21T10:00:00Z", { cause: "stripe", reason: "subscription_ended" }),
      ],
      LOG_SINCE,
    );
    expect(rows.map((r) => [r.orgId, r.kind, r.at, r.source]).sort()).toEqual([
      ["ended", "cancelled", "2026-10-20T10:00:00.000Z", "log"],
      ["ended", "payment_failed", "2026-10-06T07:00:00.000Z", "state"],
      ["overdue", "cancelled", "2026-10-21T10:00:00.000Z", "log"],
      ["overdue", "payment_failed", "2026-10-10T07:00:00.000Z", "state"],
    ]);
  });

  it("without a log, everything comes from the state now, as before", () => {
    const rows = churnHistory(
      [org("after", { status: "cancelled", storedStatus: "cancelled", pausedAt: "2026-10-16T10:00:00.000Z" })],
      [],
      null,
    );
    expect(rows.map((r) => [r.orgId, r.kind, r.source])).toEqual([["after", "cancelled", "state"]]);
  });
});

describe("the cause a route writes", () => {
  const base = { actor: { kind: "user" }, permissions: new Set(), can: () => true, user: { id: "u" } };
  it.each([
    ["Stripe", { system: "stripe" }, "stripe"],
    ["the cron", { system: "cron" }, "cron"],
    ["a platform admin", { ...base, orgId: null }, "platform_admin"],
    ["an organisation owner", { ...base, orgId: "org-1" }, "customer"],
    ["the restaurant's team", { ...base, restaurantId: "r-1", via: "membership" }, "customer"],
    ["a platform admin inside the restaurant", { ...base, restaurantId: "r-1", via: "impersonation" }, "platform_admin"],
  ])("%s", (_label, by, cause) => {
    expect(causeOf(by as unknown as EventBy)).toBe(cause);
  });
});
