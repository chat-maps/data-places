// tools/place-index.mjs: index lines, local names and the table of every place.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DuckDBInstance } from "@duckdb/node-api";
import { build } from "../src/prefixshards/build.js";
import { placeLine, indexLines, idLines, buildIds, writeIndex, exportPlaces, buildIndex, onePerItem } from "../tools/place-index.mjs";
import { PLACE_FORMAT, IDS_FORMAT, normalize, openPlaces, openPlaceIds, parsePlace, placeKey, placeScore } from "../src/places.js";

const row = (o) => ({ name_en: null, kind: "city", town: null, region: "Bavaria", country: "Germany", w: 11.36, s: 48.06, e: 11.72, n: 48.25, qrank: 1e6, population: 1.5e6, wikidata: null, ...o });

test("a line has its Wikidata item and display name at the end; empty ones are left off", () => {
  const base = { osm: "r1", name: "Munich", kind: "city", context: "Bavaria, Germany", bbox: [11.36, 48.06, 11.72, 48.25], qrank: 1e6, population: 1.5e6 };
  assert.equal(placeLine(base), "r1\tMunich\t8\tBavaria, Germany\t11.36,48.06,0.36,0.19\t60\t61");
  assert.equal(placeLine({ ...base, wikidata: "Q1726" }), "r1\tMunich\t8\tBavaria, Germany\t11.36,48.06,0.36,0.19\t60\t61\tQ1726");
  assert.equal(placeLine({ ...base, name: "München", display: "Munich" }), "r1\tMünchen\t8\tBavaria, Germany\t11.36,48.06,0.36,0.19\t60\t61\t\tMunich");
});

test("a line is read with or without the new columns", () => {
  const old = parsePlace("r1\tMunich\t8\tBavaria, Germany\t11.36,48.06,0.36,0.19\t18\t12");
  assert.equal(old.wikidata, "");
  assert.equal(old.display, "");
  const alias = parsePlace("r1\tMünchen\t8\tBavaria, Germany\t11.36,48.06,0.36,0.19\t18\t12\tQ1726\tMunich");
  assert.deepEqual([alias.name, alias.kind, alias.wikidata, alias.display], ["München", "city", "Q1726", "Munich"]);
  // Columns added after these are ignored.
  assert.equal(parsePlace("r1\tMunich\t8\t\t0,0,1,1\t0\t0\tQ1\t\tlater").wikidata, "Q1");
});

test("a box is stored as its corner, width and height, and read back as its edges", () => {
  const line = placeLine({ osm: "r1", name: "Fiji", kind: "country", bbox: [-180.0004, -21.7059, 179.9996, -12.4611], qrank: 0, population: 0 });
  assert.equal(line.split("\t")[4], "-180,-21.706,360,9.245");
  assert.deepEqual(parsePlace(line).bbox, [-180, -21.706, 180, -12.461]);
  // Whatever the edges, to 3 decimals, they come back exactly.
  for (let i = 0; i < 1000; i++) {
    const r = (x) => Math.round(x * 1e3) / 1e3;
    const w = r(Math.random() * 360 - 180), s = r(Math.random() * 180 - 90);
    const bbox = [w, s, r(w + Math.random() * 10), r(s + Math.random() * 10)];
    assert.deepEqual(parsePlace(placeLine({ osm: "r1", name: "x", kind: "city", bbox })).bbox, bbox);
  }
});

test("a line's score is from its buckets", () => {
  // 5 a QRank bucket and 1 a population bucket, in hundreds; then the box's
  // size: 0.36 × 0.19 square degrees is 10·log₁₀(0.0684) + 60 ≈ 48.
  assert.equal(placeScore("r1\tMunich\t8\tBavaria, Germany\t11.36,48.06,0.36,0.19\t60\t61\tQ1726"), (60 * 5 + 61) * 100 + 48);
  // Otherwise equal, the bigger place first.
  const big = placeScore("r2\tAnna\t10\t\t0,0,0.1,0.1\t0\t0"), small = placeScore("r3\tAnna\t10\t\t0,0,0.01,0.01\t0\t0");
  assert.ok(big > small && small > 0, `${big} ${small}`);
  // A point (a box of nothing) is smallest of all.
  assert.equal(placeScore("n4\tAnna\t10\t\t0,0,0,0\t0\t0"), 0);
});

test("a place is also listed under its local name, showing its English one", () => {
  const lines = indexLines([
    row({ osm: "r1", name: "München", name_en: "Munich", wikidata: "Q1726" }),
    // Same name but for accents: no second line.
    row({ osm: "r2", name: "Zürich", name_en: "Zurich" }),
    // No English name: one line.
    row({ osm: "r3", name: "Augsburg" }),
    // Another script.
    row({ osm: "r4", name: "東京都", name_en: "Tokyo" }),
    // Already listed under its local name (another of its rows): no copy.
    row({ osm: "r5", name: "Wien", name_en: "Vienna" }),
    row({ osm: "r5", name: "Wien", alias: true }),
  ]).map(parsePlace).map((p) => [p.osm, p.name, p.display, p.wikidata]);
  assert.deepEqual(lines, [
    ["r1", "Munich", "", "Q1726"],
    ["r2", "Zurich", "", ""],
    ["r3", "Augsburg", "", ""],
    ["r4", "Tokyo", "", ""],
    ["r5", "Vienna", "", ""],
    ["r5", "Wien", "", ""],
    ["r1", "München", "Munich", "Q1726"],
    ["r4", "東京都", "Tokyo", ""],
  ]);
});

test("every place as a table, a row each", async () => {
  const db = await (await DuckDBInstance.create(":memory:")).connect();
  const run = (s) => db.run(s);
  await run(`CREATE TABLE out (osm VARCHAR, name VARCHAR, name_en VARCHAR, kind VARCHAR, region VARCHAR, country VARCHAR, population BIGINT, qrank BIGINT, w DOUBLE, s DOUBLE, e DOUBLE, n DOUBLE, town VARCHAR, wikidata VARCHAR, alias BOOLEAN)`);
  await run(`INSERT INTO out VALUES
    ('r2', 'Wien', 'Vienna', 'city', NULL, 'Austria', 1900000, NULL, 16.18, 48.12, 16.58, 48.32, NULL, 'Q1741', false),
    ('r1', 'München', 'Munich', 'city', 'Bavaria', 'Germany', 1500000, 900000, 11.360789, 48.061602, 11.722879, 48.248116, NULL, 'Q1726', false),
    ('r1', 'Landeshauptstadt München', NULL, 'city', 'Bavaria', 'Germany', 1500000, 900000, 11.36, 48.06, 11.72, 48.25, NULL, 'Q1726', true)`);
  const dir = mkdtempSync(join(tmpdir(), "places-"));
  try {
    await exportPlaces(run, join(dir, "places.tsv.gz"));
    const tsv = gunzipSync(readFileSync(join(dir, "places.tsv.gz"))).toString().trim().split("\n").map((l) => l.split("\t"));
    assert.deepEqual(tsv, [
      ["osm", "wikidata", "name", "name_en", "kind", "town", "region", "country", "population", "qrank", "w", "s", "e", "n"],
      ["r1", "Q1726", "München", "Munich", "city", "", "Bavaria", "Germany", "1500000", "900000", "11.36079", "48.0616", "11.72288", "48.24812"],
      ["r2", "Q1741", "Wien", "Vienna", "city", "", "", "Austria", "1900000", "", "16.18", "48.12", "16.58", "48.32"],
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// A fetch that serves these bytes by range, as the bucket does.
const serve = (bytes) => async (url, init) => {
  const [a, b] = /^bytes=(\d+)-(\d+)$/.exec(init.headers.Range).slice(1).map(Number);
  const part = bytes.subarray(a, Math.min(b + 1, bytes.length));
  return new Response(part, { status: 206, headers: { "content-range": `bytes ${a}-${a + part.length - 1}/${bytes.length}` } });
};

test("openPlaces reads the index, its keys and scores worked out from the lines", async () => {
  const lines = indexLines([
    row({ osm: "r1", name: "München", name_en: "Munich", qrank: 1e6, population: 1.5e6 }),
    row({ osm: "r2", name: "Münster", qrank: 1e4, population: 3e5 }),
    row({ osm: "r3", name: "Munich", region: "North Dakota", country: "United States", qrank: 100, population: 200 }),
  ]);
  const index = await openPlaces("x", { fetch: serve(buildIndex(lines, { source: "test", timestamp: "2026-11-30T00:59:59Z" }).bytes) });
  const found = (await index.lookup("mun")).records.map((r) => [parsePlace(r.text).osm, parsePlace(r.text).name, r.score]);
  assert.deepEqual(found, [["r1", "München", placeScore(lines[0])], ["r1", "Munich", placeScore(lines[0])], ["r2", "Münster", placeScore(lines[1])], ["r3", "Munich", placeScore(lines[2])]]);
  assert.deepEqual(parsePlace((await index.lookup("munster")).records[0].text).bbox, [11.36, 48.06, 11.72, 48.25]);
  // Four lines (München's local name too), three places.
  const { built, ...meta } = index.meta;
  assert.deepEqual(meta, { format: PLACE_FORMAT, source: "test", timestamp: "2026-11-30T00:59:59Z", lines: 4, places: 3, commit: process.env.GITHUB_SHA || null });
  assert.ok(!Number.isNaN(Date.parse(built)));
});

test("the id file: each place's line under its OSM id and its Wikidata item; not other names' rows", async () => {
  const rows = [
    row({ osm: "r1", name: "München", name_en: "Munich", wikidata: "Q1726" }),
    row({ osm: "r1", name: "Monaco di Baviera", alias: true, wikidata: "Q1726" }),
    row({ osm: "n2", name: "Garching", wikidata: null }),
  ];
  const lines = idLines(rows);
  assert.deepEqual(lines.map((l) => l.split("\t").slice(0, 3)), [["r1", "r1", "Munich"], ["Q1726", "r1", "Munich"], ["n2", "n2", "Garching"]]);
  const { bytes, name } = buildIds(lines, { source: "test", timestamp: "2026-12-12T00:00:00Z" });
  assert.match(name, /^ids-[0-9a-f]{12}\.bin$/);
  const ids = await openPlaceIds("x", { fetch: serve(bytes) });
  assert.equal(ids.meta.format, IDS_FORMAT);
  assert.deepEqual((await ids.lookup("q1726")).records.map((r) => r.key), ["q1726"]);
  // The pointer names both files.
  const dir = mkdtempSync(join(tmpdir(), "ids-"));
  try {
    writeIndex({ bytes: new Uint8Array(1), name: "places-abc.bin" }, dir, { source: "test" }, { upload: false, ids: { bytes, name } });
    const pointer = JSON.parse(readFileSync(join(dir, "places.json"), "utf8"));
    assert.deepEqual(pointer, { url: "https://files.furfle.com/site/places/places-abc.bin", ids: `https://files.furfle.com/site/places/${name}`, source: "test" });
    assert.deepEqual(readFileSync(join(dir, name)), Buffer.from(bytes));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("openPlaces refuses an index of another line format", async () => {
  const line = placeLine({ osm: "r1", name: "Munich", kind: "city", bbox: [11.36, 48.06, 11.72, 48.25] });
  const file = (meta) => serve(build([line], { meta, keyOf: placeKey, scoreOf: placeScore }));
  await assert.rejects(openPlaces("x", { fetch: file({ source: "osm" }) }), /of no known format; this reader reads places-1/);
  await assert.rejects(openPlaces("x", { fetch: file({ format: "places-0" }) }), /is format places-0/);
});

test("the line format is PLACE_FORMAT's: a change here needs PLACE_FORMAT bumped", () => {
  // If this fails, the columns, placeKey or placeScore changed, and files
  // already published would be misread: bump PLACE_FORMAT, then update this.
  const line = placeLine({ osm: "r1", name: "Munich", kind: "city", context: "Bavaria, Germany", bbox: [11.36, 48.06, 11.72, 48.25], qrank: 1e6, population: 1.5e6, wikidata: "Q1726", display: "Munich" });
  assert.equal(PLACE_FORMAT, "places-1");
  assert.equal(line, "r1\tMunich\t8\tBavaria, Germany\t11.36,48.06,0.36,0.19\t60\t61\tQ1726\tMunich");
  assert.deepEqual([placeKey(line), placeScore(line)], ["Munich", 36148]);
  assert.deepEqual(parsePlace(line), { osm: "r1", name: "Munich", kind: "city", context: "Bavaria, Germany", bbox: [11.36, 48.06, 11.72, 48.25], q: 60, p: 61, wikidata: "Q1726", display: "Munich" });
  assert.equal(normalize("Wrocław, Łódź — Straße"), "wroclaw lodz strasse");
});

test("a place has one line per key: of names that normalise the same, its main one", () => {
  const lines = indexLines([
    row({ osm: "r1", name: "Krakow" }),
    row({ osm: "r1", name: "Kraków", alias: true }),
    row({ osm: "r1", name: "Krakau", alias: true }),
    // Another place of that name keeps its own.
    row({ osm: "r2", name: "Kraków", alias: true }),
  ]).map(parsePlace).map((p) => [p.osm, p.name]);
  assert.deepEqual(lines, [["r1", "Krakow"], ["r1", "Krakau"], ["r2", "Kraków"]]);
});

test("one place per Wikidata item: the town, not the district drawn around it", async () => {
  const db = await (await DuckDBInstance.create(":memory:")).connect();
  const run = (s) => db.run(s);
  await run(`CREATE TABLE out (osm VARCHAR, name VARCHAR, name_en VARCHAR, kind VARCHAR, region VARCHAR, country VARCHAR, population BIGINT, qrank BIGINT, w DOUBLE, s DOUBLE, e DOUBLE, n DOUBLE, town VARCHAR, wikidata VARCHAR, alias BOOLEAN)`);
  await run(`INSERT INTO out VALUES
    ('r2768921', 'Kraków', 'Krakow', 'district', NULL, 'Poland', 800000, 9e5, 19.79, 49.96, 20.21, 50.12, NULL, 'Q31487', false),
    ('r2768922', 'Kraków', 'Krakow', 'city', 'Lesser Poland Voivodeship', 'Poland', 800000, 9e5, 19.79, 49.96, 20.21, 50.12, NULL, 'Q31487', false),
    ('r9', 'Gmina Kłodzko', NULL, 'localadmin', 'Lower Silesia', 'Poland', 18000, 100, 16.4, 50.3, 16.8, 50.5, NULL, 'Q1', false),
    ('r8', 'Kłodzko', NULL, 'town', 'Lower Silesia', 'Poland', 26000, 100, 16.6, 50.4, 16.7, 50.5, NULL, 'Q1', false),
    ('r7', 'Elsewhere', NULL, 'town', NULL, NULL, 1, 1, 0, 0, 1, 1, NULL, NULL, false)`);
  await onePerItem(run);
  const rows = (await (await db.run(`SELECT osm, name, kind, alias FROM out ORDER BY osm, alias, name`)).getRowObjects()).map((r) => [r.osm, r.name, r.kind, r.alias]);
  assert.deepEqual(rows, [
    ["r2768922", "Kraków", "city", false],
    ["r7", "Elsewhere", "town", false],
    // The municipality's name, as the town's other name.
    ["r8", "Kłodzko", "town", false],
    ["r8", "Gmina Kłodzko", "town", true],
  ]);
});
