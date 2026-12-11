// Rebuild the published place index from its own rows, with the current
// builder (tools/place-index.mjs buildIndex's settings): for a change to the
// file format or layout, with no need to run the whole OSM build
// (tools/build-places-osm.mjs). The rows, their scores and the file's meta
// stay as they are, and so does the pointer's tsv (every place as a table).
//
//   node tools/relayout-place-index.mjs [--no-upload]
//
// Writes out/places/places-<hash>.bin; with upload, puts it in the bucket and
// points site/places/latest.json at it (tools/place-index.mjs writeIndex).

import { createHash } from "node:crypto";
import * as prefixshards from "prefixshards";
import { build } from "prefixshards/build";
import { execFileSync } from "node:child_process";
import { PLACES, placeKey } from "../src/places.js";
import { writeIndex } from "./place-index.mjs";

// The published index, whole, read from memory as the bucket would serve it.
const pointer = JSON.parse(execFileSync("curl", ["-sSf", "-H", "Cache-Control: no-cache", PLACES], { encoding: "utf8" }));
// (Its url is relative to the pointer; absolute in older ones.)
const indexUrl = new URL(pointer.url, PLACES).href;
const bytes0 = execFileSync("curl", ["-sSf", indexUrl], { maxBuffer: 1 << 30 });
const fetch = async (url, init) => {
  const m = /^bytes=(\d+)-(\d+)$/.exec(init?.headers?.Range ?? "");
  if (!m) return new Response(bytes0);
  const a = Number(m[1]), b = Math.min(Number(m[2]), bytes0.length - 1);
  return new Response(bytes0.subarray(a, b + 1), { status: 206, headers: { "content-range": `bytes ${a}-${b}/${bytes0.length}` } });
};
const magic = new TextDecoder().decode(await (await fetch(indexUrl, { headers: { Range: "bytes=0-3" } })).arrayBuffer());

if (magic !== "PSHD") throw new Error(`${indexUrl} isn't a prefixshards file`);
const index = await prefixshards.open(indexUrl, { fetch, keyOf: placeKey });
const rows = (await index.rows(index.shards)).map((r) => ({ key: r.key, score: r.score, data: r.text }));
const meta = index.meta;

const bytes = build(rows, { meta, keyOf: placeKey });
const name = `places-${createHash("sha256").update(bytes).digest("hex").slice(0, 12)}.bin`;
const { url, ...info } = pointer;
console.log(`${rows.length} rows from ${url.split("/").pop()}`);
writeIndex({ bytes, name }, new URL("../out/places/", import.meta.url).pathname, info, { upload: !process.argv.includes("--no-upload") });
