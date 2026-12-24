/**
 * A mail server the test controls: it accepts, refuses the recipient, asks
 * to try later, or says nothing at all. Mailpit always accepts, so what
 * happens to a mail when the server doesn't is tested with this one.
 *
 *   const smtp = await startFakeSmtp();   // points the app code in this process at it
 *   smtp.mode = "refuse";
 *   await smtp.close();                   // now nobody answers on the port
 *   await smtp.open();                    // and now again
 */
import net from "node:net";

export type ReceivedMail = { to: string; subject: string; messageId: string; replyTo: string | null; source: string };

export type SmtpMode =
  /** Takes every mail. */
  | "accept"
  /** 550 for the recipient: this address does not exist. */
  | "refuse"
  /** 451 for the recipient: try again later. */
  | "later"
  /** Takes the connection and never says a word. */
  | "silent";

export type FakeSmtp = {
  port: number;
  mode: SmtpMode;
  /** Mails the server has taken, in order. */
  mails: ReceivedMail[];
  /** Recipients somebody tried to reach, whatever the answer. */
  tried: string[];
  /** Runs when a mail is taken. False: the sender never hears that it was. */
  onAccept: ((mail: ReceivedMail) => boolean | void) | null;
  mailsTo(address: string): ReceivedMail[];
  open(): Promise<void>;
  close(): Promise<void>;
};

function header(source: string, name: string): string | null {
  const head = source.split("\r\n\r\n")[0].replace(/\r\n[ \t]+/g, " ");
  return new RegExp(`^${name}: (.*)$`, "im").exec(head)?.[1]?.trim() ?? null;
}

/** "=?UTF-8?Q?...?=" and "=?UTF-8?B?...?=" as text. */
function decoded(value: string | null): string {
  return (value ?? "")
    .replace(/\?=\s+=\?/g, "?==?")
    .replace(/=\?utf-8\?([qb])\?([^?]*)\?=/gi, (_, kind: string, text: string) => {
      if (kind.toLowerCase() === "b") return Buffer.from(text, "base64").toString("utf8");
      const bytes = text.replace(/_/g, " ").replace(/=([0-9A-F]{2})/gi, (_m, hex: string) => String.fromCharCode(parseInt(hex, 16)));
      return Buffer.from(bytes, "latin1").toString("utf8");
    });
}

export async function startFakeSmtp(): Promise<FakeSmtp> {
  const sockets = new Set<net.Socket>();
  let server: net.Server | null = null;

  const smtp: FakeSmtp = {
    port: 0,
    mode: "accept",
    mails: [],
    tried: [],
    onAccept: null,
    mailsTo: (address) => smtp.mails.filter((m) => m.to === address),
    open: () =>
      new Promise((resolve, reject) => {
        server = net.createServer((socket) => talk(socket));
        server.once("error", reject);
        server.listen(smtp.port, "127.0.0.1", () => {
          smtp.port = (server!.address() as net.AddressInfo).port;
          resolve();
        });
      }),
    close: () =>
      new Promise((resolve) => {
        for (const socket of sockets) socket.destroy();
        if (!server) return resolve();
        server.close(() => resolve());
        server = null;
      }),
  };

  function talk(socket: net.Socket) {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => undefined);
    if (smtp.mode === "silent") return;
    const say = (line: string) => socket.write(`${line}\r\n`);
    let buffer = "";
    let inData = false;
    let to = "";
    say("220 fake.test ESMTP");
    socket.on("data", (chunk) => {
      buffer += chunk.toString("latin1");
      for (;;) {
        if (inData) {
          const end = buffer.indexOf("\r\n.\r\n");
          if (end < 0) return;
          const source = buffer.slice(0, end);
          buffer = buffer.slice(end + 5);
          inData = false;
          const mail: ReceivedMail = {
            to,
            subject: decoded(header(source, "Subject")),
            messageId: header(source, "Message-ID") ?? "",
            replyTo: header(source, "Reply-To"),
            source,
          };
          smtp.mails.push(mail);
          if (smtp.onAccept?.(mail) === false) return;
          say("250 taken");
          continue;
        }
        const end = buffer.indexOf("\r\n");
        if (end < 0) return;
        const line = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (/^EHLO/i.test(line)) socket.write("250-fake.test\r\n250 AUTH PLAIN\r\n");
        else if (/^AUTH/i.test(line)) say("235 welcome");
        else if (/^RCPT TO:/i.test(line)) {
          to = /<([^>]*)>/.exec(line)?.[1] ?? "";
          smtp.tried.push(to);
          if (smtp.mode === "refuse") say(`550 5.1.1 <${to}> no such user`);
          else if (smtp.mode === "later") say("451 4.2.2 mailbox full");
          else say("250 ok");
        } else if (/^DATA/i.test(line)) {
          inData = true;
          say("354 go ahead");
        } else if (/^QUIT/i.test(line)) {
          say("221 bye");
          socket.end();
        } else say("250 ok");
      }
    });
  }

  await smtp.open();
  Object.assign(process.env, { SMTP_HOST: "127.0.0.1", SMTP_PORT: String(smtp.port) });
  return smtp;
}
