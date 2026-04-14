// Generates tiny transparent PNG placeholder assets for the Apple Wallet
// loyalty pass. Run from the web/ directory:
//
//   node public/loyalty/pass-assets/generate-placeholders.mjs
//
// These are only needed if you want physical PNG files on disk. The runtime
// helper (lib/loyalty/apple-pass.ts) already inlines tiny base64 PNGs and
// does not read from this directory - the files here are reference assets
// to be replaced with proper restaurant branding later.

import sharp from "sharp";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));

const transparent = { r: 255, g: 255, b: 255, alpha: 0 };

async function make(size, name) {
  const buf = await sharp({
    create: { width: size, height: size, channels: 4, background: transparent },
  })
    .png()
    .toBuffer();
  writeFileSync(join(here, name), buf);
  console.log(`wrote ${name} (${buf.length} bytes)`);
}

await make(29, "icon.png");
await make(58, "icon@2x.png");
await make(160, "logo.png");
await make(320, "logo@2x.png");
