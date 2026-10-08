/**
 * Invoices of an organisation, for the billing page. They live at Stripe;
 * nothing is stored locally. Like every billing operation the function takes
 * the Stripe client as an argument, so tests run it against a fake.
 *
 * Written against the Stripe API as typed by the installed SDK. It has not
 * run against Stripe yet: there is no test key.
 */
import { eq } from "drizzle-orm";
import type Stripe from "stripe";
import { db } from "@/lib/db";
import { organisations } from "@/lib/db/schema";
import { BillingError } from "./errors";

export interface InvoiceRow {
  id: string;
  number: string | null;
  createdAt: string;
  status: "open" | "paid" | "void" | "uncollectible";
  totalCents: number;
  amountDueCents: number;
  currency: string;
  /** Stripe's hosted invoice page (pay an open invoice, download). */
  hostedUrl: string | null;
  pdfUrl: string | null;
}

export interface InvoiceList {
  /** False: the organisation has no customer at Stripe, so there is nothing to list. */
  hasCustomer: boolean;
  invoices: InvoiceRow[];
  hasMore: boolean;
}

const SHOWN_STATUSES = new Set(["open", "paid", "void", "uncollectible"]);

/** Only links to Stripe over https leave the server. */
function stripeLink(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === "https:" && /(^|\.)stripe\.com$/.test(u.hostname) ? u.toString() : null;
  } catch {
    return null;
  }
}

/**
 * The newest invoices of the organisation's Stripe customer, newest first.
 * Drafts are left out: they are not invoices yet.
 */
export async function listInvoices(
  stripe: Stripe,
  args: { orgId: string; limit?: number },
): Promise<InvoiceList> {
  const [org] = await db
    .select({ customer: organisations.stripeCustomerId })
    .from(organisations)
    .where(eq(organisations.id, args.orgId))
    .limit(1);
  if (!org) throw new BillingError("org_not_found", "Organisation nicht gefunden.", 404);
  if (!org.customer) return { hasCustomer: false, invoices: [], hasMore: false };

  const limit = Math.min(Math.max(args.limit ?? 12, 1), 100);
  const page = await stripe.invoices.list({ customer: org.customer, limit });
  const invoices: InvoiceRow[] = [];
  for (const inv of page.data) {
    if (!inv.id || !inv.status || !SHOWN_STATUSES.has(inv.status)) continue;
    invoices.push({
      id: inv.id,
      number: inv.number ?? null,
      createdAt: new Date(inv.created * 1000).toISOString(),
      status: inv.status as InvoiceRow["status"],
      totalCents: inv.total,
      amountDueCents: inv.amount_remaining ?? inv.amount_due,
      currency: inv.currency,
      hostedUrl: stripeLink(inv.hosted_invoice_url),
      pdfUrl: stripeLink(inv.invoice_pdf),
    });
  }
  return { hasCustomer: true, invoices, hasMore: page.has_more };
}
