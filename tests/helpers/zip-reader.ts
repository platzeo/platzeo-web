/**
 * Reads a ZIP archive into `{ name: text }` for tests: the central
 * directory, then each local entry, inflated with node:zlib and checked
 * against its CRC-32. Enough for the archives lib/zip.ts writes.
 */
import { crc32, inflateRawSync } from "node:zlib";

export function readZip(bytes: Uint8Array): Record<string, string> {
  const buf = Buffer.from(bytes);
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error("zip: no end of central directory");
  const count = buf.readUInt16LE(end + 10);
  let at = buf.readUInt32LE(end + 16);
  const out: Record<string, string> = {};
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw new Error("zip: broken central directory");
    const method = buf.readUInt16LE(at + 10);
    const crc = buf.readUInt32LE(at + 16);
    const packedSize = buf.readUInt32LE(at + 20);
    const nameLength = buf.readUInt16LE(at + 28);
    const extraLength = buf.readUInt16LE(at + 30);
    const commentLength = buf.readUInt16LE(at + 32);
    const localAt = buf.readUInt32LE(at + 42);
    const name = buf.subarray(at + 46, at + 46 + nameLength).toString("utf8");
    if (buf.readUInt32LE(localAt) !== 0x04034b50) throw new Error(`zip: broken local header of ${name}`);
    const dataAt = localAt + 30 + buf.readUInt16LE(localAt + 26) + buf.readUInt16LE(localAt + 28);
    const packed = buf.subarray(dataAt, dataAt + packedSize);
    const raw = method === 8 ? inflateRawSync(packed) : packed;
    if ((crc32(raw) >>> 0) !== crc) throw new Error(`zip: CRC mismatch in ${name}`);
    out[name] = raw.toString("utf8");
    at += 46 + nameLength + extraLength + commentLength;
  }
  return out;
}
