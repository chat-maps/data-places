// Uploads to the chat-maps R2 bucket through the site's upload proxy
// (chat-maps/website worker/index.js), which passes each request on to
// Cloudflare's R2 API with a token that can edit R2: in CLOUDFLARE_API_TOKEN,
// or added to requests to maps.cldellow.com by a proxy (as in a Claude Code
// cloud environment). MEDIA_UPLOAD names another address to upload through.
// For local runs; the workflows upload with the bucket's S3 keys instead.
// (From chat-maps/website tools/media.mjs.)

import { execFileSync } from "node:child_process";

export const PUBLIC = "https://chat-maps-r2.cldellow.com";
const UPLOAD = process.env.MEDIA_UPLOAD || "https://maps.cldellow.com/upload/";

const curl = (args) => execFileSync("curl", ["-sS", ...args], { encoding: "utf8", maxBuffer: 1 << 20 });

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// Cloudflare's API asks for a pause now and then ("please wait and consider
// throttling", code 971): wait and try again, longer each time.
export function upload(file, key, type = "application/octet-stream") {
  const auth = process.env.CLOUDFLARE_API_TOKEN ? ["-H", `Authorization: Bearer ${process.env.CLOUDFLARE_API_TOKEN}`] : [];
  for (let attempt = 0; ; attempt++) {
    const out = curl(["-X", "PUT", ...auth, "-H", `Content-Type: ${type}`, "--data-binary", `@${file}`,
      UPLOAD + key.replace(/^site\//, "")]);
    let res;
    try {
      res = JSON.parse(out);
    } catch {
      throw new Error(`${file}: upload failed: ${UPLOAD} answered ${out.slice(0, 200)}`);
    }
    if (res.success) return;
    if (attempt < 6 && res.errors?.some((e) => e.code === 971 || e.code === 10058)) {
      const wait = 15000 * 2 ** attempt;
      console.error(`${file}: Cloudflare asks to slow down; trying again in ${wait / 1000}s`);
      sleep(wait);
      continue;
    }
    throw new Error(`${file}: upload failed: ${JSON.stringify(res.errors)}`);
  }
}
