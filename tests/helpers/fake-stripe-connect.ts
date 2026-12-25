/**
 * A stand-in for Stripe's API for payments on connected accounts, as an HTTP
 * server on the port the test server's STRIPE_CONNECT_API_URL names. The app
 * talks to it through the real SDK, so requests, retries, idempotency keys
 * and errors take the way they take in production. It keeps to the rules the
 * app relies on:
 *
 * - the same idempotency key gets the same answer and does nothing twice;
 * - an object is only found on the account it belongs to;
 * - what succeeded cannot be cancelled, what was cancelled cannot succeed;
 * - `refund_application_fee` gives back our share in proportion.
 *
 * `scripts/stripe-connect-try.mjs` checks the same steps against the sandbox.
 */
import http from "node:http";
import Stripe from "stripe";
import { FAKE_STRIPE_PORT, TEST_CONNECT_WEBHOOK_SECRET } from "../../scripts/test-env.mjs";

type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
type Call = { method: string; path: string; account: string | null; params: Obj; key: string | null; version: string | null };

class Refusal extends Error {
  constructor(
    readonly status: number,
    readonly error: Obj,
  ) {
    super(String(error.message ?? error.code));
  }
}
const invalid = (code: string, message = code, status = 400) =>
  new Refusal(status, { type: "invalid_request_error", code, message });

/** `a[b][0]=c` as Stripe reads it. */
function parseForm(text: string): Obj {
  const out: Obj = {};
  for (const [name, raw] of new URLSearchParams(text)) {
    const path = name.replace(/\]/g, "").split("[");
    let at = out;
    path.slice(0, -1).forEach((part) => (at = at[part] ??= {}));
    at[path[path.length - 1]] = raw === "true" ? true : raw === "false" ? false : raw;
  }
  return out;
}

export type FakeConnect = Awaited<ReturnType<typeof startFakeConnect>>;

/** `waitMs`: the port may be taken by a test on another screen for that long. */
export async function startFakeConnect(waitMs = 50_000) {
  const objects = new Map<string, Obj>();
  const answers = new Map<string, { status: number; body: Obj }>();
  const calls: Call[] = [];
  let counter = 0;
  const now = () => Math.floor(Date.now() / 1000);
  const id = (prefix: string) => `${prefix}_fake${Date.now().toString(36)}${(++counter).toString(36)}`;
  const put = (object: Obj): Obj => {
    objects.set(object.id, object);
    return object;
  };
  const withSecret = (intent: Obj) => put({ ...intent, client_secret: `${intent.id}_secret_fake` });
  const all = (kind: string, account: string | null) =>
    [...objects.values()].filter((o) => o.object === kind && o.account_ === account).reverse();

  const fake = {
    calls,
    /** 503 to every request. */
    down: false,
    /** Do what the next requests (of these) ask for and hang up before answering. */
    dropAnswers: 0,
    dropOnly: null as ((call: Call) => boolean) | null,
    /** Requests that make something at these paths wait on their way here. */
    hold: null as { path: RegExp; until: Promise<void> } | null,
    /** Refuse requests to paths that match. */
    refuse: null as { path: RegExp; status: number; error: Obj } | null,
    /** Our share of a payment does not show up yet. */
    hideFees: false,
    /** What the bank says to a charge without the guest. */
    bank: "yes" as "yes" | "card_declined" | "authentication_required" | "processing",
    add: put,
    get: (objectId: string) => objects.get(objectId) as Obj,
    /** The intent a browser knows only by its secret. */
    bySecret: (secret: string) => objects.get(secret.split("_secret_")[0]) as Obj,
    list: (kind: string) => [...objects.values()].filter((o) => o.object === kind),
    callsTo: (method: string, path: RegExp) => calls.filter((c) => c.method === method && path.test(c.path)),
    /** The guest enters a card that works. */
    guestPays: (intentId: string) => succeed(open(intentId)),
    guestIsDeclined(intentId: string) {
      const intent = open(intentId);
      const problem = { type: "card_error", code: "card_declined", decline_code: "generic_decline" };
      intent[intent.object === "setup_intent" ? "last_setup_error" : "last_payment_error"] = problem;
      return intent;
    },
    /** An account that has entered everything. */
    completeAccount(accountId: string, changes: Obj = {}) {
      return Object.assign(objects.get(accountId)!, {
        charges_enabled: true,
        payouts_enabled: true,
        details_submitted: true,
        capabilities: { card_payments: "active", transfers: "active" },
        requirements: { currently_due: [], past_due: [], disabled_reason: null },
        external_accounts: { data: [{ object: "bank_account", country: "DE", last4: "4321", default_for_currency: true }] },
        ...changes,
      });
    },
    dispute(intentId: string, amount = objects.get(intentId)!.amount) {
      const intent = objects.get(intentId)!;
      return put({
        id: id("dp"), object: "dispute", account_: intent.account_, amount, currency: "eur", created: now(),
        reason: "fraudulent", status: "needs_response", balance_transactions: [], payment_intent: intentId, evidence_details: { due_by: now() + 7 * 86_400 },
      });
    },
    /** Stripe sends what these payments brought to the bank. */
    payout(intentIds: string[], arrives: Date, status = "in_transit") {
      const booked = intentIds.map((i) => objects.get(objects.get(i)!.latest_charge)!.balance_transaction as Obj);
      const payout = put({
        id: id("po"), object: "payout", account_: objects.get(intentIds[0])!.account_, created: now(), status,
        amount: booked.reduce((sum, b) => sum + b.net, 0), arrival_date: Math.floor(arrives.getTime() / 1000),
      });
      for (const b of booked) b.payout = payout.id;
      return payout;
    },
    /** An event of a connected account, with the object as it is now. */
    event(type: string, object: Obj, changes: Obj = {}): Stripe.Event {
      return JSON.parse(
        JSON.stringify({
          id: id("evt"), object: "event", api_version: "2026-03-25.dahlia", created: now(), livemode: false,
          account: object.object === "account" ? object.id : object.account_, type, data: { object }, ...changes,
        }),
      );
    },
    signed(event: Stripe.Event, secret = TEST_CONNECT_WEBHOOK_SECRET) {
      const rawBody = JSON.stringify(event);
      const signature = Stripe.webhooks.generateTestHeaderString({ payload: rawBody, secret } as Parameters<
        typeof Stripe.webhooks.generateTestHeaderString
      >[0]);
      return { rawBody, signature };
    },
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };

  function open(intentId: string): Obj {
    const intent = objects.get(intentId)!;
    if (intent.status === "succeeded" || intent.status === "canceled") throw invalid(`${intent.object}_unexpected_state`);
    return intent;
  }
  function succeed(intent: Obj): Obj {
    intent.status = "succeeded";
    intent.payment_method ??= put({ id: id("pm"), object: "payment_method", account_: intent.account_, customer: intent.customer ?? null }).id;
    if (intent.object === "payment_intent") {
      const fee = put({ id: id("fee"), object: "application_fee", account_: null, amount: intent.application_fee_amount ?? 0, amount_refunded: 0, entries: [] });
      intent.latest_charge = put({
        id: id("ch"), object: "charge", account_: intent.account_, status: "succeeded", amount: intent.amount, amount_refunded: 0,
        currency: intent.currency, created: now(), payment_intent: intent.id, application_fee: fee.id, application_fee_amount: fee.amount,
        balance_transaction: bookedOf(intent.amount, fee.amount),
      }).id;
    }
    return intent;
  }

  /** Stripe keeps 1.5 % and 25 cents of a European card. */
  function bookedOf(amount: number, ours: number): Obj {
    const stripes = Math.round(amount * 0.015) + 25;
    const fee_details = [{ type: "stripe_fee", amount: stripes }, { type: "application_fee", amount: ours }];
    return { id: id("txn"), object: "balance_transaction", amount, fee: stripes + ours, net: amount - stripes - ours, fee_details, payout: null };
  }

  function giveBackFee(fee: Obj, amount: number, metadata: Obj): Obj {
    if (amount > fee.amount - fee.amount_refunded) throw invalid("application_fee_already_refunded");
    fee.amount_refunded += amount;
    const entry = { id: id("fr"), object: "fee_refund", amount, metadata, created: now() };
    fee.entries.push(entry);
    return entry;
  }

  function handle({ method, path, account, params, version }: Call): Obj {
    const [, , kind, objectId, action] = path.split("/");
    const own = (wanted = objectId): Obj => {
      const found = objects.get(wanted);
      if (!found || (found.account_ ?? null) !== account) throw invalid("resource_missing", `No such object: ${wanted}`, 404);
      return found;
    };
    const page = (name: string) => {
      const [from, to] = [Number(params.created?.gte ?? 0), Number(params.created?.lte ?? Infinity)];
      const data = all(name, account).filter(
        (o) => o.created >= from && o.created <= to && (!params.customer || o.customer === params.customer) && (!params.payment_intent || o.payment_intent === params.payment_intent),
      );
      return { object: "list", data, has_more: false, url: path };
    };
    const base = (object: string, prefix: string) => ({ id: id(prefix), object, account_: account, created: now(), metadata: params.metadata ?? {} });

    switch (`${method} ${kind}${objectId ? "/:id" : ""}${action ? `/${action}` : ""}`) {
      case "POST accounts":
        // Express with the losses at Stripe exists since this version.
        if (params.controller?.losses?.payments === "stripe" && version !== "2026-06-24.preview") throw invalid("parameter_invalid");
        return put({
          ...base("account", "acct"), account_: undefined, charges_enabled: false, payouts_enabled: false, details_submitted: false,
          capabilities: { card_payments: "inactive", transfers: "inactive" },
          requirements: { currently_due: ["external_account"], past_due: [], disabled_reason: "requirements.past_due" },
          controller: params.controller,
        });
      case "GET accounts/:id":
        return own();
      case "POST accounts/:id/login_links":
        return { object: "login_link", url: `https://connect.stripe.test/express/${objectId}` };
      case "POST account_links":
        return { object: "account_link", url: `https://connect.stripe.test/setup/${params.account}`, expires_at: now() + 300 };
      case "POST customers":
        return put(base("customer", "cus"));
      case "POST payment_method_domains":
        return put({ ...base("payment_method_domain", "pmd"), domain_name: params.domain_name });
      case "POST payment_methods/:id/detach":
        return Object.assign(own(), { customer: null, detached: true });

      case "POST setup_intents":
        return withSecret({ ...base("setup_intent", "seti"), status: "requires_payment_method", customer: params.customer, last_setup_error: null });
      case "POST payment_intents": {
        const intent = withSecret({
          ...base("payment_intent", "pi"), status: "requires_payment_method",
          amount: Number(params.amount), currency: params.currency, application_fee_amount: Number(params.application_fee_amount ?? 0),
          customer: params.customer ?? null, payment_method: params.payment_method ?? null, latest_charge: null, last_payment_error: null,
        });
        if (!params.confirm) return intent;
        if (own(params.payment_method).detached) throw invalid("payment_method_unexpected_state");
        if (fake.bank === "yes") return succeed(intent);
        if (fake.bank === "processing") return Object.assign(intent, { status: "processing" });
        intent.payment_method = null;
        intent.last_payment_error = { type: "card_error", code: fake.bank };
        throw new Refusal(402, { type: "card_error", code: fake.bank, message: "Your card was declined.", payment_intent: intent });
      }
      case "GET setup_intents":
      case "GET payment_intents":
        return page(kind.slice(0, -1));
      case "GET setup_intents/:id":
        return own();
      case "GET payment_intents/:id": {
        const intent = own();
        return JSON.stringify(params.expand ?? "").includes("latest_charge") && intent.latest_charge
          ? { ...intent, latest_charge: { ...objects.get(intent.latest_charge), ...(fake.hideFees ? { application_fee: null } : {}) } }
          : intent;
      }
      case "POST setup_intents/:id/cancel":
      case "POST payment_intents/:id/cancel":
        // The bank is at it: Stripe does not take it back.
        if (own().status === "processing") throw invalid("payment_intent_unexpected_state");
        return Object.assign(open(objectId), { status: "canceled" });

      case "POST refunds": {
        const charge = own(own(params.payment_intent).latest_charge);
        const amount = Number(params.amount);
        const disputed = all("dispute", account).some((d) => d.payment_intent === params.payment_intent && !["won", "lost"].includes(d.status) && !d.status.startsWith("warning_"));
        if (disputed) throw invalid("charge_disputed");
        const calledBack = all("dispute", account)
          .filter((d) => d.payment_intent === params.payment_intent && d.status === "lost")
          .reduce((sum, d) => sum + d.amount, 0);
        if (amount > charge.amount - charge.amount_refunded - calledBack) throw invalid("charge_already_refunded");
        const fee = objects.get(charge.application_fee)!;
        charge.amount_refunded += amount;
        if (params.refund_application_fee) giveBackFee(fee, Math.round((fee.amount * amount) / charge.amount), {});
        return put({ ...base("refund", "re"), amount, status: "succeeded", payment_intent: params.payment_intent, failure_reason: null });
      }
      case "GET balance":
        return {
          object: "balance",
          available: [],
          pending: [{ currency: "eur", amount: all("charge", account).filter((c) => !c.balance_transaction.payout).reduce((sum, c) => sum + c.balance_transaction.net, 0) }],
        };
      case "GET balance_transactions": {
        const data = all("charge", account).filter((c) => c.balance_transaction.payout === params.payout).map((c) => ({ ...c.balance_transaction, source: c }));
        return { object: "list", data, has_more: false, url: path };
      }
      case "GET refunds":
      case "GET charges":
      case "GET payouts":
      case "GET disputes":
        return page(kind.slice(0, -1));
      case "GET refunds/:id":
      case "GET disputes/:id":
      case "GET application_fees/:id":
      case "GET payment_methods/:id":
        return own();
      case "GET application_fees/:id/refunds":
        return { object: "list", data: own().entries, has_more: false, url: path };
      case "POST application_fees/:id/refunds": {
        return giveBackFee(own(), Number(params.amount), params.metadata ?? {});
      }
      default:
        throw invalid("unknown_path", `${method} ${path}`, 404);
    }
  }

  const server = http.createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req) text += chunk;
    const url = new URL(req.url ?? "/", "http://fake");
    const call: Call = {
      method: req.method ?? "GET",
      path: url.pathname,
      account: (req.headers["stripe-account"] as string | undefined) ?? null,
      params: { ...parseForm(url.search.slice(1)), ...parseForm(text) },
      key: (req.headers["idempotency-key"] as string | undefined) ?? null,
      version: (req.headers["stripe-version"] as string | undefined) ?? null,
    };
    calls.push(call);
    if (call.method === "POST" && fake.hold?.path.test(call.path)) await fake.hold.until;
    const answer = (status: number, body: Obj) => {
      if (fake.dropAnswers > 0 && (fake.dropOnly?.(call) ?? true)) {
        fake.dropAnswers -= 1;
        return req.socket.destroy();
      }
      res.writeHead(status, { "Content-Type": "application/json", "Request-Id": id("req") });
      // Two ids of the stand-in are not part of Stripe's objects.
      res.end(JSON.stringify(body, (k, v) => (k === "account_" ? undefined : v)));
    };
    if (fake.down) return answer(503, { error: { type: "api_error", message: "down" } });
    if (fake.refuse?.path.test(call.path)) return answer(fake.refuse.status, { error: fake.refuse.error });
    const known = call.key && answers.get(`${call.account} ${call.key}`);
    if (known) return answer(known.status, known.body);
    let result: { status: number; body: Obj };
    try {
      result = { status: 200, body: structuredClone(handle(call)) };
    } catch (err) {
      if (!(err instanceof Refusal)) throw err;
      result = { status: err.status, body: { error: structuredClone(err.error) } };
    }
    if (call.key) answers.set(`${call.account} ${call.key}`, result);
    answer(result.status, result.body);
  });
  // One port for all: a browser test on another screen may have it right now.
  const giveUpAt = Date.now() + waitMs;
  for (;;) {
    const problem = await new Promise<NodeJS.ErrnoException | null>((resolve) => {
      server.once("error", resolve);
      server.listen(FAKE_STRIPE_PORT, "127.0.0.1", () => {
        server.off("error", resolve);
        resolve(null);
      });
    });
    if (!problem) break;
    if (problem.code !== "EADDRINUSE" || Date.now() > giveUpAt) throw problem;
    await new Promise((r) => setTimeout(r, 200));
  }
  return fake;
}
