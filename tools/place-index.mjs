// Writes the place index from place rows, for tools/build-places-osm.mjs:
// one prefixshards file (chat-maps/prefixshards) of index lines, keyed by place name,
// ranked by how well known a place is. See src/places.js for the line
// format.
//
// The file is too big for the repo and for the site's static files, so it
// lives in the chat-maps R2 bucket at site/places/places-<hash>.bin (the hash
// is of its bytes, so each build gets its own address), and the pointer
// site/places/latest.json (PLACES in src/places.js) points the site at
// the current one. Beside it, cells-<hash>.bin holds the same lines sorted by
// where they are (src/cells.js), for a region's own index (src/region.js);
// the pointer's cells names it. writeIndex uploads them through
// tools/upload.mjs.

import { mkdirSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { deflateRawSync } from "node:zlib";
import { join } from "node:path";
import { build } from "../src/prefixshards/build.js";
import { Writer, compare, toColumns } from "../src/prefixshards/format.js";
import { CELL_FORMAT, CELL_HEADER_BYTES, CELL_MAGIC, CELL_VERSION, cellOf } from "../src/cells.js";
import { normalize as keyForm } from "../src/prefixshards/normalize.js";
import { KINDS, PLACE_FORMAT, normalize, placeKey, placeScore } from "../src/places.js";
import { shortNameLines } from "./place-names.mjs";
import { PUBLIC, upload } from "./upload.mjs";

const round = (x) => Math.round(Number(x) * 1e3) / 1e3;
// Tenths of a power of ten (decibels): QRank 1,000,000 is 60, population
// 1,500,000 is 61. 0 for none.
const bucket = (x) => (Number(x) >= 1 ? Math.max(1, Math.floor(Math.log10(Number(x)) * 10)) : 0);
const clean = (s) => String(s).replace(/[\t\n]/g, " ").trim();

/**
 * One index line. Empty columns at the end are left off.
 * @param {object} r  { osm, name, kind (one of KINDS), context, bbox [w,s,e,n], qrank, population,
 *   wikidata ("Q64"), display (the name to show, when it isn't the line's name) }
 */
export function placeLine(r) {
  const kind = Math.max(KINDS.indexOf(r.kind), 0);
  const [w, s, e, n] = r.bbox.map(round);
  const cols = [r.osm, clean(r.name), kind, clean(r.context || ""), [w, s, round(e - w), round(n - s)].join(","), bucket(r.qrank), bucket(r.population),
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
  // One line per place and key: of its names that come out the same
  // ("Kraków" and "Krakow", "Ado-Ekiti" and "Ado Ekiti"), its main one.
  const lines = [];
  const have = new Set();
  const add = (r, name, display) => {
    const k = `${r.osm}\t${keyForm(name)}`;
    if (!keyForm(name) || have.has(k)) return;
    have.add(k);
    lines.push(rowLine(r, display ? { name, display } : { name }));
  };
  const main = rows.filter((r) => !r.alias);
  for (const r of [...main, ...rows.filter((r) => r.alias)]) add(r, r.name_en || r.name);
  for (const r of rows) if (r.name_en && r.name) add(r, r.name, r.name_en);
  return lines;
}

// A place's kind, best first, for choosing among rows with one Wikidata item:
// a town over the municipality around it, over a park, over a part.
export const KIND_ORDER = `CASE WHEN kind IN ('megacity', 'city', 'town', 'village', 'hamlet') THEN 0
  WHEN kind IN ('country', 'dependency', 'region', 'county', 'localadmin', 'locality') THEN 1
  WHEN kind IN ('ski_area', 'university', 'park', 'protected_area') THEN 2 ELSE 3 END`;

/**
 * One place per Wikidata item, in the build's place rows (table out): OSM
 * often draws one place twice (Kraków the city and the district around it,
 * a town and its municipality), and both would be found. Keeps the best
 * kind, then a relation over a way over a point, then the biggest; the others'
 * names become the kept one's other names. (The boundary file keeps all.)
 */
export async function onePerItem(run) {
  await run(`
CREATE OR REPLACE TEMP TABLE item_rank AS
SELECT osm, wikidata, row_number() OVER (PARTITION BY wikidata ORDER BY ${KIND_ORDER},
  CASE substr(osm, 1, 1) WHEN 'r' THEN 0 WHEN 'w' THEN 1 ELSE 2 END, (e - w) * (n - s) DESC, osm) AS rk
FROM out WHERE NOT alias AND wikidata IS NOT NULL`);
  await run(`
CREATE OR REPLACE TEMP TABLE item_drop AS
SELECT d.osm AS dropped, k.osm AS kept FROM item_rank d JOIN item_rank k ON k.wikidata = d.wikidata AND k.rk = 1 WHERE d.rk > 1`);
  await run(`
INSERT INTO out
SELECT DISTINCT k.osm, coalesce(o.name_en, o.name), NULL, k.kind, k.region, k.country, k.population, k.qrank, k.w, k.s, k.e, k.n, k.town, k.wikidata, true
FROM item_drop x JOIN out k ON k.osm = x.kept AND NOT k.alias JOIN out o ON o.osm = x.dropped
WHERE lower(coalesce(o.name_en, o.name)) <> lower(coalesce(k.name_en, k.name))`);
  await run(`DELETE FROM out WHERE osm IN (SELECT dropped FROM item_drop)`);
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
  FROM out WHERE NOT alias ORDER BY osm, kind, name
) TO '${file}' (FORMAT csv, DELIMITER '\t', HEADER, COMPRESSION gzip)`);
}

/**
 * The index file's meta: the line format (PLACE_FORMAT), the data's source
 * and timestamp, how many index lines (before short names) and distinct
 * places, and when and from which commit it was built.
 * @param {{source: string, timestamp: string}} info
 * @param {{lines: number, places: number}} counts
 */
export function indexMeta({ source, timestamp }, { lines, places }) {
  return { format: PLACE_FORMAT, source, timestamp, lines, places, built: new Date().toISOString(), commit: process.env.GITHUB_SHA || null };
}

const named = (prefix, bytes) => `${prefix}-${createHash("sha256").update(bytes).digest("hex").slice(0, 12)}.bin`;

/**
 * The index file for these place lines and short-name lines, and the cell
 * file of the same lines (cellFile).
 * @param {string[]} all
 * @param {object} meta  stored in the file (indexMeta)
 * @returns {{bytes: Uint8Array, name: string, cells: {bytes: Uint8Array, name: string}}}
 *   name: places-<hash>.bin
 */
export function indexFile(all, meta) {
  // Ranked by placeScore, which the summaries keep the best of, for short
  // queries; neither key nor score is stored, as both come from the line.
  const bytes = build(all, { meta, keyOf: placeKey, scoreOf: placeScore });
  return { bytes, name: named("places", bytes), cells: cellFile(all, meta) };
}

/**
 * The cell file of these lines: the same lines as the index, sorted by
 * where they are (src/cells.js), so a region's can be read on their own.
 * At zoom 8 (cells 1.4 degrees across), the planet's is about 28 MB, and
 * a city's cells about 100 kB.
 * @param {string[]} all
 * @param {object} meta  the index's meta (indexMeta)
 * @returns {{bytes: Uint8Array, name: string}}  name: cells-<hash>.bin
 */
export function cellFile(all, meta, { maxZoom = 8 } = {}) {
  const cells = Array.from({ length: maxZoom + 1 }, () => new Map());
  for (const line of all) {
    const { zoom, number } = cellOf(line, maxZoom);
    if (!cells[zoom].has(number)) cells[zoom].set(number, []);
    cells[zoom].get(number).push(line);
  }
  const dir = new Writer();
  const blobs = [];
  for (const zoom of cells) {
    const numbers = [...zoom.keys()].sort((a, b) => a - b);
    dir.uint(numbers.length);
    numbers.forEach((n, i) => dir.uint(n - (i ? numbers[i - 1] : 0)));
    for (const n of numbers) {
      const blob = deflateRawSync(toColumns(zoom.get(n).sort(compare)), { level: 9 });
      dir.uint(blob.length);
      blobs.push(blob);
    }
  }
  const metaBytes = new TextEncoder().encode(JSON.stringify({ format: CELL_FORMAT, maxZoom, index: meta }));
  const contents = deflateRawSync(dir.done(), { level: 9 });
  const head = new Uint8Array(CELL_HEADER_BYTES);
  head.set(CELL_MAGIC);
  const view = new DataView(head.buffer);
  view.setUint32(4, CELL_VERSION, true);
  view.setUint32(8, metaBytes.length, true);
  view.setUint32(12, contents.length, true);
  const bytes = Buffer.concat([head, metaBytes, contents, ...blobs]);
  return { bytes: new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.length), name: named("cells", bytes) };
}

/**
 * The index file for these lines.
 * @param {string[]} lines
 * @param {{source: string, timestamp: string}} info  stored in the file
 * @returns {{bytes: Uint8Array, name: string}}  name: places-<hash>.bin
 */
export function buildIndex(lines, info) {
  // "Municipality of Jasper" is also listed as "Jasper".
  const all = [...lines, ...shortNameLines(lines)];
  return indexFile(all, indexMeta(info, { lines: lines.length, places: new Set(lines.map((l) => l.split("\t", 1)[0])).size }));
}

/**
 * Write the index file and its cell file into outDir, with places.json
 * beside them (the pointer to them once published: url, the index, and
 * cells); with upload, also put them in the bucket, then the pointer
 * (site/places/latest.json), which switches the site to them.
 */
export function writeIndex({ bytes, name, cells }, outDir, info, { upload: send = true } = {}) {
  mkdirSync(outDir, { recursive: true });
  const file = join(outDir, name);
  writeFileSync(file, bytes);
  console.log(`${file}: ${(bytes.length / 1e6).toFixed(1)} MB`);
  const cellsFile = join(outDir, cells.name);
  writeFileSync(cellsFile, cells.bytes);
  console.log(`${cellsFile}: ${(cells.bytes.length / 1e6).toFixed(1)} MB`);
  // The pointer to them once published, also beside them, for publishing
  // them another way (the Place index workflow uploads with the bucket's keys).
  const key = `site/places/${name}`;
  const cellsKey = `site/places/${cells.name}`;
  const json = JSON.stringify({ url: `${PUBLIC}/${key}`, cells: `${PUBLIC}/${cellsKey}`, ...info }, null, 2) + "\n";
  writeFileSync(join(outDir, "places.json"), json);
  if (!send) return file;
  upload(file, key, "application/octet-stream");
  upload(cellsFile, cellsKey, "application/octet-stream");
  upload(join(outDir, "places.json"), "site/places/latest.json", "application/json");
  console.log(`uploaded ${PUBLIC}/${key}; site/places/latest.json points at it`);
  return file;
}
