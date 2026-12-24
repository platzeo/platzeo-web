/**
 * Two server processes, one database: a change taken by one process reaches
 * the event stream served by the other, in both directions; and a client
 * whose process is killed and restarted learns that it missed something.
 *
 * The second process is the same production build as the test server,
 * started here on its own port and stopped again at the end. The test server
 * itself is never restarted: other test files share it.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import http from "node:http";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { WEB_DIR, testServerEnv } from "../../scripts/test-env.mjs";
import { resetDb } from "../helpers/db";
import { change, openStream, type Stream } from "../helpers/events";
import { createOwnedRestaurant, type OwnedRestaurant } from "../helpers/fixtures";
import { login } from "../helpers/auth";
import { TEST_PORT } from "../helpers/env";
import { request, type CookieJar } from "../helpers/http";

const SECOND_PORT = TEST_PORT + 17;
const NEXT_BIN = join(WEB_DIR, "node_modules", "next", "dist", "bin", "next");

let second: ChildProcess | null = null;
let home: OwnedRestaurant;
let jar: CookieJar;
let reservationId: string;
const open: Stream[] = [];
const log: string[] = [];
const t0 = Date.now();
const note = (text: string) => {
  const line = `+${String(Date.now() - t0).padStart(6)} ms  ${text}`;
  log.push(line);
  console.log(line);
};

function healthy(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const req = http.get({ host: "localhost", port, path: "/api/health", timeout: 2_000 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on("error", () => resolve(false));
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function startSecond(): Promise<void> {
  second = spawn(process.execPath, [NEXT_BIN, "start", "--hostname", "localhost", "--port", String(SECOND_PORT)], {
    cwd: WEB_DIR,
    env: testServerEnv(),
    stdio: "ignore",
    windowsHide: true,
  });
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    if (await healthy(SECOND_PORT)) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`the second server did not come up on port ${SECOND_PORT}`);
}

async function killSecond(): Promise<void> {
  const child = second;
  second = null;
  if (!child?.pid) return;
  // Hard kill, as a crash would be: no chance to say goodbye to clients.
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    child.kill("SIGKILL");
  }
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline && (await healthy(SECOND_PORT))) {
    await new Promise((r) => setTimeout(r, 100));
  }
}

/** PATCH the reservation through the process on `port`. */
function patchVia(port: number, body: unknown): Promise<number> {
  if (port === TEST_PORT) {
    return request(`/api/admin/reservations/${reservationId}`, { jar, method: "PATCH", json: body }).then((r) => r.status);
  }
  const payload = JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "localhost",
        port,
        path: `/api/admin/reservations/${reservationId}`,
        method: "PATCH",
        headers: {
          Host: `localhost:${port}`,
          Cookie: jar.header(),
          "Content-Type": "application/json",
          "Content-Length": String(Buffer.byteLength(payload)),
        },
      },
      (res) => {
        res.resume();
        res.on("end", () => resolve(res.statusCode ?? 0));
      },
    );
    req.on("error", reject);
    req.end(payload);
  });
}

async function stream(options: Parameters<typeof openStream>[0]): Promise<Stream> {
  const s = await openStream(options);
  open.push(s);
  return s;
}

const updated = (e: Parameters<ReturnType<typeof change>>[0]) =>
  change("reservation", reservationId)(e) && e.json?.action === "reservation.updated";

beforeAll(async () => {
  await resetDb();
  home = await createOwnedRestaurant();
  jar = await login(home.owner.email, home.owner.password);
  const created = await request("/api/admin/reservations", {
    jar,
    json: {
      guestFirstName: "Zwei",
      guestLastName: "Prozesse",
      guestEmail: "zwei.prozesse@platzeo-test.example",
      date: new Date().toISOString().slice(0, 10),
      time: "12:00",
      partySize: 2,
      source: "phone",
      notifyGuest: false,
    },
  });
  expect(created.status, created.body).toBe(201);
  reservationId = created.json<{ id: string }>().id;
  await startSecond();
  note(`second server process up on port ${SECOND_PORT} (first: ${TEST_PORT}), same database`);
}, 120_000);

afterAll(async () => {
  for (const s of open) s.close();
  await killSecond();
});

it("a change taken by one process reaches the stream of the other, both ways", async () => {
  const onFirst = await stream({ jar });
  const onSecond = await stream({ jar, port: SECOND_PORT });
  expect(onSecond.status).toBe(200);
  await onFirst.waitFor((e) => e.event === "ready");
  await onSecond.waitFor((e) => e.event === "ready");
  note("one stream open on each process");

  let started = Date.now();
  expect(await patchVia(TEST_PORT, { partySize: 3 })).toBe(200);
  await onSecond.waitFor(updated, 3_000);
  note(`write through ${TEST_PORT} -> event on the stream of ${SECOND_PORT} after ${Date.now() - started} ms`);
  expect(Date.now() - started).toBeLessThan(3_000);
  await onFirst.waitFor(updated, 3_000);

  const seenOnFirst = onFirst.events.length;
  started = Date.now();
  expect(await patchVia(SECOND_PORT, { partySize: 4 })).toBe(200);
  await onFirst.waitFor((e) => updated(e) && onFirst.events.indexOf(e) >= seenOnFirst, 3_000);
  note(`write through ${SECOND_PORT} -> event on the stream of ${TEST_PORT} after ${Date.now() - started} ms`);
  expect(Date.now() - started).toBeLessThan(3_000);

  // Every process sends the same event id for the same change.
  const idsFirst = onFirst.events.filter(updated).map((e) => e.id);
  await onSecond.waitFor((e) => updated(e) && e.id === idsFirst[idsFirst.length - 1], 3_000);
  const idsSecond = onSecond.events.filter(updated).map((e) => e.id);
  expect(idsFirst).toEqual(idsSecond);
}, 30_000);

it("a client recovers when its process is killed and restarted", async () => {
  const client = await stream({ jar, port: SECOND_PORT });
  await client.waitFor((e) => e.event === "ready");
  expect(await patchVia(TEST_PORT, { partySize: 5 })).toBe(200);
  await client.waitFor(updated, 3_000);
  const lastSeen = client.lastEventId();
  note(`client on ${SECOND_PORT} is live, last event id ${lastSeen}`);

  await killSecond();
  await client.waitClosed(10_000);
  note(`process on ${SECOND_PORT} killed; the client's stream ended`);

  // Life goes on in the other process while this one is down.
  expect(await patchVia(TEST_PORT, { partySize: 6 })).toBe(200);
  note(`a change was made through ${TEST_PORT} while ${SECOND_PORT} was down`);

  await startSecond();
  note(`process on ${SECOND_PORT} restarted`);

  const back = await stream({ jar, port: SECOND_PORT, lastEventId: lastSeen });
  expect(back.status).toBe(200);
  const ready = await back.waitFor((e) => e.event === "ready");
  note(`client reconnected with Last-Event-ID ${lastSeen}: ready ${ready.data}`);
  // The client is told it missed something and refetches.
  expect(ready.json?.resync).toBe(true);
  expect(Number(ready.id)).toBeGreaterThan(Number(lastSeen));

  // And it is live again.
  const started = Date.now();
  expect(await patchVia(TEST_PORT, { partySize: 2 })).toBe(200);
  await back.waitFor(updated, 3_000);
  note(`live again: event after ${Date.now() - started} ms`);

  // A client that missed nothing is told so.
  const calm = await stream({ jar, port: SECOND_PORT, lastEventId: back.lastEventId() });
  const calmReady = await calm.waitFor((e) => e.event === "ready");
  note(`reconnect with the newest id ${back.lastEventId()}: ready ${calmReady.data}`);
}, 120_000);
