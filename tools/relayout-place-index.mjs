// Rebuild the published place index from its own lines, with the current
// builder (tools/place-index.mjs): for a change to the file's layout or
// meta, with no need to run the whole OSM build (tools/build-places-osm.mjs).
// The lines, and the data's source and timestamp, stay as they are. It reads
// the published file with this checkout's reader, so a change to the line
// format itself (PLACE_FORMAT) needs the OSM build.
//
//   node tools/relayout-place-index.mjs [--no-upload]
//
// Writes out/places/places-<hash>.bin and its cell file, cells-<hash>.bin;
// with upload, puts them in the bucket and points site/places/latest.json at
// them (tools/place-index.mjs writeIndex).

import { execFileSync } from "node:child_process";
import { open } from "../src/prefixshards/index.js";
import { PLACES, placeKey, placeScore } from "../src/places.js";
import { indexFile, indexMeta, writeIndex } from "./place-index.mjs";

// The published index, whole, read from memory as the bucket would serve it.
const pointer = JSON.parse(execFileSync("curl", ["-sSf", "-H", "Cache-Control: no-cache", PLACES], { encoding: "utf8" }));
const bytes0 = execFileSync("curl", ["-sSf", pointer.url], { maxBuffer: 1 << 30 });
const fetch = async (url, init) => {
  const m = /^bytes=(\d+)-(\d+)$/.exec(init?.headers?.Range ?? "");
  if (!m) return new Response(bytes0);
  const a = Number(m[1]), b = Math.min(Number(m[2]), bytes0.length - 1);
  return new Response(bytes0.subarray(a, b + 1), { status: 206, headers: { "content-range": `bytes ${a}-${b}/${bytes0.length}` } });
};

// (Not openPlaces: the published file may predate the meta's format.)
const index = await open(pointer.url, { fetch, keyOf: placeKey, scoreOf: placeScore });
const all = (await index.rows(index.shards)).map((r) => r.text);
const old = index.meta;
const { url, ...info } = pointer;
// Index lines before short names: as counted when built (once named places).
const lines = old.lines ?? old.places;
const meta = indexMeta(info, { lines, places: new Set(all.map((l) => l.split("\t", 1)[0])).size });
console.log(`${all.length} lines from ${url.split("/").pop()}`);
writeIndex(indexFile(all, meta), new URL("../out/places/", import.meta.url).pathname, info, { upload: !process.argv.includes("--no-upload") });
