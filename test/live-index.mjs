// A fetch for the published place index, for tests: the pointer (PLACES)
// read once from the bucket, and the index file it names served by range
// from out/places/, downloaded there the first time.

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { PLACES } from "../src/places.js";

const dir = new URL("../out/places/", import.meta.url).pathname;

export function liveIndexFetch() {
  const pointer = JSON.parse(execFileSync("curl", ["-sSf", "-H", "Cache-Control: no-cache", PLACES], { encoding: "utf8" }));
  let bytes = null;
  const file = () => {
    if (bytes) return bytes;
    const name = pointer.url.split("/").pop();
    const path = dir + name;
    // The name holds the start of the file's sha256 (places-<hash>.bin).
    const want = /^places-([0-9a-f]+)\.bin$/.exec(name)?.[1];
    const good = (b) => !want || createHash("sha256").update(b).digest("hex").startsWith(want);
    if (existsSync(path) && good(readFileSync(path))) return (bytes = readFileSync(path));
    mkdirSync(dir, { recursive: true });
    // Test files run in parallel processes: each downloads into its own file.
    const part = `${path}.${process.pid}.part`;
    execFileSync("curl", ["-sSf", "-o", part, pointer.url]);
    if (!good(readFileSync(part))) {
      rmSync(part, { force: true });
      throw new Error(`place index: ${pointer.url} doesn't match its hash`);
    }
    renameSync(part, path);
    return (bytes = readFileSync(path));
  };
  return async (url, init) => {
    if (url === PLACES) return new Response(JSON.stringify(pointer));
    if (url !== pointer.url) return new Response("", { status: 404 });
    const all = file();
    const m = /^bytes=(\d+)-(\d+)$/.exec(init?.headers?.Range ?? "");
    if (!m) return new Response(all);
    const a = Number(m[1]);
    const b = Math.min(Number(m[2]), all.length - 1);
    return new Response(all.subarray(a, b + 1), { status: 206, headers: { "content-range": `bytes ${a}-${b}/${all.length}` } });
  };
}
