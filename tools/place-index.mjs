// Writes the place index from place rows, for tools/build-places-osm.mjs:
// one prefixshards file (chat-maps/prefixshards) of index lines, keyed by place name,
// ranked by how well known a place is. See src/places.js for the line
// format.
//
// The file is too big for the repo and for the site's static files, so it
// lives in the chat-maps R2 bucket at site/places/places-<hash>.bin (the hash
// is of its bytes, so each build gets its own address), and the pointer
// site/places/latest.json (PLACES in src/places.js) points the site at
// the current one. writeIndex uploads them through tools/upload.mjs.

import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { build } from "prefixshards/build";
import { KINDS, normalize, placeKey } from "../src/places.js";
import { shortNameLines } from "./place-names.mjs";
import { PUBLIC, upload } from "./upload.mjs";

const round = (x) => Math.round(Number(x) * 1e3) / 1e3;
const qBucket = (q) => (q ? Math.max(1, Math.floor(Math.log10(Number(q)) * 3)) : 0);
const pBucket = (p) => (p ? Math.max(1, Math.floor(Math.log10(Number(p)) * 2)) : 0);
const clean = (s) => String(s).replace(/[\t\n]/g, " ").trim();

/**
 * One index line. Empty columns at the end are left off.
 * @param {object} r  { osm, name, kind (one of KINDS), context, bbox [w,s,e,n], qrank, population,
 *   wikidata ("Q64"), display (the name to show, when it isn't the line's name) }
 */
export function placeLine(r) {
  const kind = Math.max(KINDS.indexOf(r.kind), 0);
  const cols = [r.osm, clean(r.name), kind, clean(r.context || ""), r.bbox.map(round).join(","), qBucket(r.qrank), pBucket(r.population),
    clean(r.wikidata || ""), clean(r.display || "")];
  while (cols.length > 7 && cols.at(-1) === "") cols.pop();
  return cols.join("\t");
}

/**
 * The line for a row of the build's place table (tools/build-places-osm.mjs
 * out): { osm, name, name_en, kind, town, region, country, w, s, e, n,
 * qrank, population, wikidata }; under its English name, else its name,
 * unless name is given (then with display, the name to show).
 */
export function rowLine(r, { name = r.name_en || r.name, display } = {}) {
  return placeLine({
    osm: r.osm,
    name,
    display,
    wikidata: r.wikidata,
    kind: r.kind,
    // Region and country, enough to tell same-named places apart; a park's,
    // ski area's or neighbourhood's town first.
    context: [r.town, r.kind === "region" || r.kind === "country" ? null : r.region, r.kind === "country" ? null : r.country].filter(Boolean).join(", "),
    bbox: [r.w, r.s, r.e, r.n],
    qrank: r.qrank,
    population: r.population,
  });
}

/**
 * The index lines for the build's place rows: a line for each row, under its
 * English name, else its name; and for each place whose local name is
 * another (München, Wien, 東京都), a line under that too, showing the
 * English name ("munchen" finds "Munich (München)"). Not where the place
 * already has a line under that name.
 */
export function indexLines(rows) {
  const lines = rows.map((r) => rowLine(r));
  const have = new Set(lines.map((l) => {
    const [osm, name] = l.split("\t", 2);
    return `${osm}\t${normalize(name)}`;
  }));
  for (const r of rows) {
    if (!r.name_en || !r.name) continue;
    const k = `${r.osm}\t${normalize(r.name)}`;
    if (!normalize(r.name) || have.has(k)) continue;
    have.add(k);
    lines.push(rowLine(r, { name: r.name, display: r.name_en }));
  }
  return lines;
}

/**
 * Every place as a table, a row each (no other names), gzipped, with a
 * header: osm, wikidata, name (OSM's name), name_en, kind, town, region,
 * country, population, qrank, w, s, e, n. From the build's place rows
 * (table out, see tools/build-places-osm.mjs).
 */
export async function exportPlaces(run, file) {
  await run(`
COPY (
  SELECT osm, wikidata, name, name_en, kind, town, region, country, population, qrank,
    round(w, 5) AS w, round(s, 5) AS s, round(e, 5) AS e, round(n, 5) AS n
  FROM out WHERE NOT alias ORDER BY osm
) TO '${file}' (FORMAT csv, DELIMITER '\t', HEADER, COMPRESSION gzip)`);
}

// The rank the index's summaries keep the best of, for short queries:
// The app's search (chat-maps/website js/core/places.js) scores by the same buckets.
const rank = (line) => {
  const c = line.split("\t");
  return Number(c[5]) * 10 + Number(c[6]) * 3;
};

/**
 * The index file for these lines.
 * @param {string[]} lines
 * @param {object} info  stored in the file
 * @returns {{bytes: Uint8Array, name: string}}  name: places-<hash>.bin
 */
export function buildIndex(lines, info) {
  // "Municipality of Jasper" is also listed as "Jasper".
  const all = [...lines, ...shortNameLines(lines)];
  const bytes = build(all.map((line) => ({ key: placeKey(line), score: rank(line), data: line })), { meta: { ...info, places: lines.length }, keyOf: placeKey });
  const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 12);
  return { bytes, name: `places-${hash}.bin` };
}

/**
 * Write the index file into outDir, with places.json beside it (the pointer
 * to it once published); with tsv (every place, see exportPlaces), also that,
 * named for the same build. With upload, also put them in the bucket, then
 * the pointer (site/places/latest.json), which switches the site to them.
 *
 * The pointer names the files relative to itself ({ url: "places-<hash>.bin",
 * tsv: "places-<hash>.tsv.gz", source, timestamp }), so a copy of the folder
 * works anywhere.
 */
export function writeIndex({ bytes, name }, outDir, info, { upload: send = true, tsv } = {}) {
  mkdirSync(outDir, { recursive: true });
  const file = join(outDir, name);
  writeFileSync(file, bytes);
  console.log(`${file}: ${(bytes.length / 1e6).toFixed(1)} MB`);
  const files = [[file, name, "application/octet-stream"]];
  const pointer = { url: name, ...info };
  if (tsv) {
    pointer.tsv = name.replace(/\.bin$/, ".tsv.gz");
    copyFileSync(tsv, join(outDir, pointer.tsv));
    files.push([join(outDir, pointer.tsv), pointer.tsv, "application/gzip"]);
  }
  // The pointer, also beside them, for publishing them another way (the
  // Place index workflow uploads with the bucket's keys).
  writeFileSync(join(outDir, "places.json"), JSON.stringify(pointer, null, 2) + "\n");
  if (!send) return file;
  for (const [local, published, type] of files) upload(local, `site/places/${published}`, type);
  upload(join(outDir, "places.json"), "site/places/latest.json", "application/json");
  console.log(`uploaded ${files.map(([, n]) => n).join(", ")} to ${PUBLIC}/site/places/; latest.json points at them`);
  return file;
}
