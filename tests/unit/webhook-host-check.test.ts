/**
 * AR-11: a webhook whose host name leads into a private network is refused
 * when it is saved, not only when a delivery is made. The check takes its
 * answers from a resolver the test supplies; nothing is looked up for real.
 */
import { describe, expect, it } from "vitest";
import { webhookHostCheck } from "@/lib/webhook-host-check";
import type { HostResolver } from "@/lib/webhooks";

const PRODUCTION = { NODE_ENV: "production" };
const answers =
  (...addresses: string[]): HostResolver =>
  async () =>
    addresses.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
const failing: HostResolver = async () => {
  throw new Error("ENOTFOUND");
};
const never: HostResolver = () => new Promise(() => undefined);

describe("webhookHostCheck", () => {
  it("accepts a name whose addresses are all public", async () => {
    expect(await webhookHostCheck("https://hooks.kunde.example/platzeo", answers("93.184.216.34"), PRODUCTION)).toBe("ok");
    expect(
      await webhookHostCheck("https://hooks.kunde.example/platzeo", answers("93.184.216.34", "2606:2800:220:1:248:1893:25c8:1946"), PRODUCTION),
    ).toBe("ok");
  });

  it.each(["127.0.0.1", "10.0.0.5", "192.168.1.20", "172.16.3.4", "169.254.169.254", "::1", "fd00::1"])(
    "refuses a public-looking name that resolves to %s",
    async (address) => {
      expect(await webhookHostCheck("https://intern.kunde.example/hook", answers(address), PRODUCTION)).toBe("private");
    },
  );

  it("refuses a name with one private address among public ones", async () => {
    expect(
      await webhookHostCheck("https://gemischt.kunde.example/hook", answers("93.184.216.34", "10.1.2.3"), PRODUCTION),
    ).toBe("private");
  });

  it("does not refuse a name that gives no answer, or none in time", async () => {
    expect(await webhookHostCheck("https://tippfehler.kunde.test/hook", failing, PRODUCTION)).toBe("unresolved");
    expect(await webhookHostCheck("https://leer.kunde.test/hook", answers(), PRODUCTION)).toBe("unresolved");
    const started = Date.now();
    expect(await webhookHostCheck("https://langsam.kunde.test/hook", never, PRODUCTION, 50)).toBe("unresolved");
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("does not look up an IP literal; the check by the text of the address has judged it", async () => {
    const boom: HostResolver = async () => {
      throw new Error("must not be called");
    };
    expect(await webhookHostCheck("https://93.184.216.34/hook", boom, PRODUCTION)).toBe("ok");
    expect(await webhookHostCheck("https://[2606:2800:220:1:248:1893:25c8:1946]/hook", boom, PRODUCTION)).toBe("ok");
    expect(await webhookHostCheck("kein url", boom, PRODUCTION)).toBe("unresolved");
  });
});
