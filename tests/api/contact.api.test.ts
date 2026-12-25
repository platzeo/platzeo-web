// The contact form of the public site: the message reaches our mailbox, what
// was typed is text and not markup, and one address cannot flood us.
import { beforeAll, expect, it } from "vitest";
import { resetDb } from "../helpers/db";
import { uniqueEmail, uniqueId } from "../helpers/env";
import { randomIp, request } from "../helpers/http";
import { waitForMail } from "../helpers/mailpit";

beforeAll(() => resetDb());

it("sends the message to our mailbox and stops after five from one address", async () => {
  const name = `Greta ${uniqueId()}`;
  const ip = randomIp();
  const send = (fields: object) =>
    request("/api/contact", { ip, json: { topic: "gruendungspartner", name, email: uniqueEmail("wirt"), message: "Hallo\n<b>Gruß</b>", ...fields } });

  const refused = await send({ email: "keine-adresse", message: " " });
  expect(refused.status).toBe(400);
  expect(Object.keys(refused.json<{ errors: object }>().errors).sort()).toEqual(["email", "message"]);

  const sent = await send({});
  expect(sent.status, sent.body).toBe(200);
  const mail = await waitForMail({ to: "hallo@platzeo.de", subject: `Gründungspartner: ${name}` });
  expect(mail.text).toContain("<b>Gruß</b>");
  expect(mail.html).not.toContain("<b>Gruß</b>");

  for (let i = 0; i < 3; i++) await send({ message: "" });
  expect((await send({})).status).toBe(429);
});
