/**
 * A DNS server on the port CUSTOM_DOMAIN_DNS_SERVERS names
 * (scripts/test-env.mjs). It knows the entries a test gives it, and that
 * every name below kunden.platzeo.de has one address of each kind.
 */
import { createSocket } from "node:dgram";
import { FAKE_DNS_PORT } from "./env";

export const OUR_V4 = "192.0.2.10";
export const OUR_V6 = "2001:db8::10";

export interface DnsEntry {
  a?: string[];
  aaaa?: string[];
  cname?: string;
  txt?: string;
  /** The name's own servers do not answer (SERVFAIL). */
  broken?: true;
}

export interface FakeDns {
  /** Replaces what a name has; null takes it out of DNS. */
  set(name: string, entry: DnsEntry | null): void;
  close(): Promise<void>;
}

const TYPES = { a: 1, cname: 5, txt: 16, aaaa: 28 } as const;

const encodeName = (name: string) =>
  Buffer.concat([...name.split(".").map((label) => Buffer.from([label.length, ...Buffer.from(label)])), Buffer.from([0])]);

function encodeV6(address: string): Buffer {
  const [head, tail = ""] = address.split("::");
  const left = head.split(":").filter(Boolean);
  const right = tail.split(":").filter(Boolean);
  const groups = [...left, ...Array<string>(8 - left.length - right.length).fill("0"), ...right];
  return Buffer.from(groups.map((group) => group.padStart(4, "0")).join(""), "hex");
}

function record(name: string, type: number, data: Buffer): Buffer {
  const head = Buffer.alloc(10);
  head.writeUInt16BE(type, 0);
  head.writeUInt16BE(1, 2);
  head.writeUInt16BE(data.length, 8);
  return Buffer.concat([encodeName(name), head, data]);
}

export async function startFakeDns(): Promise<FakeDns> {
  const entries = new Map<string, DnsEntry>();
  const entryOf = (name: string): DnsEntry | undefined =>
    name.endsWith(".kunden.platzeo.de") ? { a: [OUR_V4], aaaa: [OUR_V6] } : entries.get(name);

  /** The records of a name for one question, along its CNAME; null for a name that does not exist. */
  function answers(name: string, type: number): Buffer[] | null {
    const entry = entryOf(name);
    if (!entry) return null;
    if (entry.cname) {
      const alias = record(name, TYPES.cname, encodeName(entry.cname));
      return type === TYPES.cname ? [alias] : [alias, ...(answers(entry.cname, type) ?? [])];
    }
    if (type === TYPES.txt) return entry.txt ? [record(name, type, Buffer.from([entry.txt.length, ...Buffer.from(entry.txt)]))] : [];
    if (type === TYPES.a) return (entry.a ?? []).map((ip) => record(name, type, Buffer.from(ip.split(".").map(Number))));
    if (type === TYPES.aaaa) return (entry.aaaa ?? []).map((ip) => record(name, type, encodeV6(ip)));
    return [];
  }

  const socket = createSocket("udp4");
  socket.on("message", (query, from) => {
    const labels: string[] = [];
    let at = 12;
    while (query[at] > 0) {
      labels.push(query.toString("latin1", at + 1, at + 1 + query[at]));
      at += query[at] + 1;
    }
    const question = query.subarray(12, at + 5);
    const name = labels.join(".").toLowerCase();
    const found = entries.get(name)?.broken ? [] : answers(name, query.readUInt16BE(at + 1));
    const head = Buffer.alloc(12);
    query.copy(head, 0, 0, 2);
    // Answer, recursion available; 2 SERVFAIL, 3 no such name.
    head.writeUInt16BE(0x8180 | (entries.get(name)?.broken ? 2 : found ? 0 : 3), 2);
    head.writeUInt16BE(1, 4);
    head.writeUInt16BE(found?.length ?? 0, 6);
    socket.send(Buffer.concat([head, question, ...(found ?? [])]), from.port, from.address);
  });
  await new Promise<void>((resolve, reject) => socket.once("error", reject).bind(FAKE_DNS_PORT, "127.0.0.1", resolve));

  return {
    set: (name, entry) => void (entry ? entries.set(name, entry) : entries.delete(name)),
    close: () => new Promise((resolve) => socket.close(() => resolve())),
  };
}
