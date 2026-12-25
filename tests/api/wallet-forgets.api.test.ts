/**
 * Passes of deleted loyalty cards lose the guest's name
 * (lib/loyalty/wallet-retire.ts). The guest is deleted through the server,
 * which has no wallet keys. The rest runs in this process with keys made for
 * the test: Google and the push service of Apple are stand-ins, the calls of
 * the phone go to the real handlers and the pass is really signed.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

vi.hoisted(() => {
  const slot = process.env.PLATZEO_TEST_SLOT;
  process.env.DATABASE_URL = `postgres://platzeo:platzeo@127.0.0.1:54329/platzeo_test${slot && slot !== "0" ? `_${slot}` : ""}`;
});
const { emptyLoyaltyObject, sendPassPush } = vi.hoisted(() => ({ emptyLoyaltyObject: vi.fn(), sendPassPush: vi.fn() }));
vi.mock("@/lib/loyalty/google-pass", async (load) => ({ ...(await load<object>()), emptyLoyaltyObject }));
vi.mock("@/lib/loyalty/apns", async (load) => ({ ...(await load<object>()), sendPassPush }));

import { GET as listChanged } from "@/app/api/loyalty/apple-webservice/v1/devices/[deviceLibraryIdentifier]/registrations/[passTypeIdentifier]/route";
import { GET as fetchPass } from "@/app/api/loyalty/apple-webservice/v1/passes/[passTypeIdentifier]/[serialNumber]/route";
import { emptyWallets } from "@/lib/loyalty/wallet-retire";
import { login } from "../helpers/auth";
import { db, resetDb, schema } from "../helpers/db";
import { uniqueEmail } from "../helpers/env";
import { createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { request, type CookieJar } from "../helpers/http";
import { readZip } from "../helpers/zip-reader";

const PASS_TYPE = "pass.test.platzeo";
const DEVICE = "0123456789abcdef";
const DAY = 86_400_000;

let home: OwnedRestaurant;
let owner: CookieJar;
let programId: string;
let certs: string;

/** A key and a certificate for it: enough to sign a pass nobody checks. */
async function writeCertificates(dir: string) {
  // @ts-expect-error it has no types
  const { default: forge } = await import("node-forge");
  const keys = forge.pki.rsa.generateKeyPair(1024);
  const cert = forge.pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = "01";
  cert.validity.notAfter = new Date(Date.now() + 365 * DAY);
  const name = [{ name: "commonName", value: "platzeo test" }];
  cert.setSubject(name);
  cert.setIssuer(name);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  for (const file of ["pass.pem", "AppleWWDRCAG4.pem"]) writeFileSync(join(dir, file), forge.pki.certificateToPem(cert));
  writeFileSync(join(dir, "pass.key"), forge.pki.privateKeyToPem(keys.privateKey));
}

beforeAll(async () => {
  certs = mkdtempSync(join(tmpdir(), "platzeo-pass-"));
  await writeCertificates(certs);
  Object.assign(process.env, {
    APPLE_WALLET_CERT_DIR: certs,
    APPLE_WALLET_PASS_TYPE_ID: PASS_TYPE,
    APPLE_WALLET_TEAM_ID: "TESTTEAM",
    APPLE_WALLET_SIGNER_CERT: "pass.pem",
    APPLE_WALLET_WWDR_CERT: "AppleWWDRCAG4.pem",
    APPLE_WALLET_SIGNER_KEY: "pass.key",
    GOOGLE_WALLET_ISSUER_ID: "1",
    GOOGLE_WALLET_SERVICE_ACCOUNT_EMAIL: "test@example.com",
    GOOGLE_WALLET_SERVICE_ACCOUNT_KEY: "not-a-key",
  });
  await resetDb();
  home = await createOwnedRestaurant();
  owner = await login(home.owner.email, home.owner.password);
  const [program] = await db
    .insert(schema.loyaltyPrograms)
    .values({ restaurantId: home.restaurant.id, slug: randomBytes(4).toString("hex"), active: true, mode: "stamp", stampsRequired: 10, rewardTitle: "Kaffee" })
    .returning();
  programId = program.id;
}, 120_000);

afterAll(async () => {
  rmSync(certs, { recursive: true, force: true });
  const client = (globalThis as unknown as { dbClient?: { end: (o: { timeout: number }) => Promise<void> } }).dbClient;
  delete (globalThis as { dbClient?: unknown }).dbClient;
  await client?.end({ timeout: 5 });
});

beforeEach(async () => {
  emptyLoyaltyObject.mockReset();
  sendPassPush.mockReset().mockResolvedValue("sent");
  await db.delete(schema.walletPassesToEmpty);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const left = () => db.select().from(schema.walletPassesToEmpty);

/** A guest with a card in a wallet, deleted by the owner. */
async function deletedCard(wallet: { googleObjectId?: string; appleSerialNumber?: string }) {
  const [guest] = await db
    .insert(schema.guests)
    .values({ restaurantId: home.restaurant.id, firstName: "Erika", lastName: "Muster", email: uniqueEmail("erika"), phone: "" })
    .returning();
  const [card] = await db
    .insert(schema.loyaltyCards)
    .values({ programId, guestId: guest.id, cardNumber: `C-${randomBytes(6).toString("hex")}`, qrToken: randomBytes(16).toString("hex"), stampCount: 7, ...wallet })
    .returning();
  if (wallet.appleSerialNumber) {
    await db.insert(schema.loyaltyAppleDeviceRegistrations).values({
      cardId: card.id,
      deviceLibraryIdentifier: DEVICE,
      passTypeIdentifier: PASS_TYPE,
      pushToken: "push-token-of-the-phone",
    });
  }
  const res = await request(`/api/admin/guests/${guest.id}`, { method: "DELETE", jar: owner });
  expect(res.status, res.body).toBe(200);
  return card;
}

it("Google Wallet: asks again the next night until the name is off the pass", async () => {
  await deletedCard({ googleObjectId: "1.card_test" });
  emptyLoyaltyObject.mockRejectedValueOnce(new Error("503"));
  expect(await emptyWallets()).toMatchObject({ google: 0, waiting: 1 });
  expect(await left()).toHaveLength(1);

  expect(await emptyWallets()).toMatchObject({ google: 1, waiting: 0 });
  expect(emptyLoyaltyObject).toHaveBeenLastCalledWith("1.card_test");
  expect(await left()).toEqual([]);
});

it("Apple Wallet: the phone is told, fetches a void pass without anything of the guest, and is forgotten", async () => {
  const serial = randomUUID();
  const card = await deletedCard({ appleSerialNumber: serial });
  await emptyWallets();
  expect(sendPassPush).toHaveBeenCalledWith("push-token-of-the-phone", PASS_TYPE);

  const changed = () =>
    listChanged(new Request(`http://phone.test/?passesUpdatedSince=${Date.now() + DAY}`), {
      params: Promise.resolve({ deviceLibraryIdentifier: DEVICE, passTypeIdentifier: PASS_TYPE }),
    });
  const pass = (token: string) =>
    fetchPass(new Request("http://phone.test/", { headers: { Authorization: `ApplePass ${token}` } }), {
      params: Promise.resolve({ passTypeIdentifier: PASS_TYPE, serialNumber: serial }),
    });

  expect(((await (await changed()).json()) as { serialNumbers: string[] }).serialNumbers).toEqual([serial]);
  expect((await pass("wrong")).status).toBe(401);
  const answer = await pass(card.qrToken);
  expect(answer.status).toBe(200);
  const text = readZip(new Uint8Array(await answer.arrayBuffer()))["pass.json"];
  expect(JSON.parse(text)).toMatchObject({ serialNumber: serial, voided: true });
  for (const trace of ["Erika", card.cardNumber, card.qrToken, "barcode", "webServiceURL"]) expect(text).not.toContain(trace);

  expect(await left()).toEqual([]);
  expect((await changed()).status).toBe(204);
  expect((await pass(card.qrToken)).status).toBe(401);

  // A phone that never asks is forgotten after 30 days.
  await deletedCard({ appleSerialNumber: randomUUID() });
  await emptyWallets(new Date(Date.now() + 29 * DAY));
  expect(await left()).toHaveLength(1);
  await emptyWallets(new Date(Date.now() + 31 * DAY));
  expect(await left()).toEqual([]);
});
