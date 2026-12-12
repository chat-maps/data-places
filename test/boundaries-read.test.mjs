// src/boundaries.js: reading the boundary file, on a build of
// test/fixtures/boundaries-sample.fgb (tools/boundaries.mjs boundaryIndex),
// then a few reads of the published one.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { boundaryIndex } from "../tools/boundaries.mjs";
import { BOUNDARIES, boundaryOf, parentsOf, neighboursOf, childrenOf } from "../src/boundaries.js";

const FIXTURE = new URL("./fixtures/boundaries-sample.fgb", import.meta.url).pathname;

// The published files for the fixture, by name: boundaries.json, .fgb, .idx.
// Tiny pages, so a lookup has more than one to pick from. Two Wikidata
// items: Q10, drawn twice (County, best, and Township), and Q20 (Square).
const ITEMS = [
  { wikidata: "Q10", osm: "r8", kind: "county", admin_level: 6 },
  { wikidata: "Q10", osm: "r10", kind: "localadmin", admin_level: 8 },
  { wikidata: "Q20", osm: "r1", kind: "city", admin_level: 8 },
];
function boundaryFiles() {
  const { pointer, idx } = boundaryIndex(FIXTURE, { pageBytes: 64, items: ITEMS });
  return { pointer, files: { "boundaries.json": new TextEncoder().encode(JSON.stringify(pointer)), [pointer.fgb]: new Uint8Array(readFileSync(FIXTURE)), [pointer.idx]: idx } };
}

// A server whose files can change under a reader (a new build going out),
// logging what it's asked for.
function server(initial) {
  let current = { ...initial };
  const asked = [];
  const fetch = async (url, opts = {}) => {
    const name = String(url).split("/").pop();
    const m = /bytes=(\d+)-(\d+)/.exec(opts.headers?.Range || "");
    asked.push(m ? [name, +m[1], +m[2]] : [name]);
    const bytes = current[name];
    if (!bytes) return new Response("", { status: 404 });
    return m ? new Response(bytes.subarray(+m[1], +m[2] + 1), { status: 206 }) : new Response(bytes);
  };
  return { fetch, asked, set: (files) => (current = { ...files }) };
}

let n = 0;
const fresh = () => {
  const { pointer, files } = boundaryFiles();
  const s = server(files);
  // Each test its own address: nothing cached from another.
  return { pointer, files, ...s, opts: { fetch: s.fetch, base: `http://test${n++}/` } };
};

test("a place's feature by id: its outline, with its lists and tags parsed", async () => {
  const { opts } = fresh();
  const f = await boundaryOf("r1", opts);
  assert.equal(f.type, "Feature");
  assert.equal(f.geometry.type, "Polygon");
  assert.equal(f.properties.name, "Square");
  // Its lists: summaries of the places, with their boxes and centres.
  assert.deepEqual(f.properties.parents, [{ osm: "r3", name: "Région à accents", kind: "region", bbox: [-1, -1, 3, 2], centre: [0.5, 0.5] }]);
  assert.deepEqual(f.properties.children.map((p) => p.osm), ["w2"]);
  assert.deepEqual(f.properties.neighbours, [{ osm: "r4", name: "East", kind: "town", bbox: [1, 0, 2, 1], centre: [1.5, 0.5] }]);
  assert.deepEqual([f.properties.centre_lon, f.properties.centre_lat], [0.6484, 0.6484]);
  assert.equal((await boundaryOf("w2", opts)).geometry.type, "MultiPolygon");
  assert.equal(await boundaryOf("r999", opts), null);
  assert.equal(await boundaryOf("n5", opts), null);
});

test("by Wikidata item: the best of its features, the others as alternatives", async () => {
  const { opts } = fresh();
  const county = await boundaryOf("Q10", opts);
  assert.equal(county.properties.osm, "r8");
  assert.deepEqual(county.properties.alternatives, [{ osm: "r10", kind: "localadmin", admin_level: 8 }]);
  assert.equal((await boundaryOf("q10", opts)).properties.osm, "r8");
  const square = await boundaryOf("Q20", opts);
  assert.deepEqual([square.properties.osm, square.properties.alternatives], ["r1", []]);
  assert.equal(await boundaryOf("Q99", opts), null);
  // By OSM id: no alternatives.
  assert.equal((await boundaryOf("r8", opts)).properties.alternatives, undefined);
  // And its lists.
  assert.deepEqual((await parentsOf("Q10", opts)).map((p) => p.osm), ["r3"]);
  assert.deepEqual((await childrenOf("Q10", opts)).map((p) => p.osm), ["r9", "r10"]);
});

test("by Wikidata item, with pick: the one it chooses, read alone", async () => {
  const { pointer, opts, asked } = fresh();
  const given = [];
  const town = await boundaryOf("Q10", { ...opts, pick: (cands) => (given.push(cands), cands.find((c) => c.kind === "localadmin")) });
  assert.deepEqual(given, [[{ osm: "r8", kind: "county", admin_level: 6 }, { osm: "r10", kind: "localadmin", admin_level: 8 }]]);
  assert.equal(town.properties.osm, "r10");
  assert.deepEqual(town.properties.alternatives, [{ osm: "r8", kind: "county", admin_level: 6 }]);
  // One read of the file (the header is in the pointer): Township's feature, not County's.
  assert.deepEqual(asked.filter(([name]) => name === pointer.fgb).length, 1);
  // Its osm id will do; nothing is none of them.
  assert.equal((await boundaryOf("Q10", { ...opts, pick: () => "r10" })).properties.osm, "r10");
  assert.equal(await boundaryOf("Q10", { ...opts, pick: (cands) => cands.find((c) => c.kind === "country") }), null);
  assert.equal((await boundaryOf("Q10", { ...opts, pick: (cands) => cands.find((c) => c.kind === "country") ?? cands[0] })).properties.osm, "r8");
});

test("the id index: an item's lines best first, on one page", () => {
  const { pointer, files } = boundaryFiles();
  const lines = new TextDecoder().decode(files[pointer.idx]).split("\n").filter(Boolean);
  assert.deepEqual(lines.filter((l) => l.startsWith("Q10\t")).map((l) => l.split("\t").slice(3)), [["r8", "county", "6"], ["r10", "localadmin", "8"]]);
  const firsts = pointer.pages.map(([id]) => id);
  assert.equal(new Set(firsts).size, firsts.length, "no item split across pages");
});

test("maxBytes: null for a feature bigger than that", async () => {
  const { opts } = fresh();
  assert.equal(await boundaryOf("r1", { ...opts, maxBytes: 10 }), null);
  assert.equal((await boundaryOf("r1", { ...opts, maxBytes: 1e6 })).properties.name, "Square");
});

const ids = (list) => list.map((p) => p.osm);

test("parentsOf: nearest first, from the one feature; not read again once it has been", async () => {
  const { opts, asked } = fresh();
  const parents = await parentsOf("w7", opts);
  assert.deepEqual(ids(parents), ["r10", "r8", "r3"]);
  assert.deepEqual(parents[0], { osm: "r10", name: "Township", kind: "localadmin", bbox: [-0.9, 1.2, -0.1, 1.9], centre: [-0.55, 1.55] });
  const before = asked.length;
  assert.deepEqual(ids(await parentsOf("w7", opts)), ["r10", "r8", "r3"]);
  // And its other lists: from the feature already read.
  assert.deepEqual(await childrenOf("w7", opts), []);
  assert.equal(asked.length, before);
  assert.deepEqual(await parentsOf("r3", opts), []);
  assert.equal(await parentsOf("n5", opts), null);
});

test("neighboursOf: the places next to it", async () => {
  const { pointer, opts, asked } = fresh();
  assert.deepEqual(ids(await neighboursOf("r1", opts)), ["r4"]);
  // One read of the file: r1's feature, not r4's.
  assert.equal(asked.filter(([name]) => name === pointer.fgb).length, 1);
  assert.deepEqual(await neighboursOf("r8", opts), []);
  assert.equal(await neighboursOf("n5", opts), null);
});

test("childrenOf: the places whose nearest parent it is", async () => {
  const { opts } = fresh();
  assert.deepEqual((await childrenOf("r3", opts)).map((p) => [p.osm, p.name]), [["r1", "Square"], ["r4", "East"]]);
  assert.deepEqual(ids(await childrenOf("r8", opts)), ["r9", "r10"]);
  assert.deepEqual(await childrenOf("r4", opts), []);
  assert.equal(await childrenOf("n5", opts), null);
});

// The same features published as another build (another version, other names).
function rebuilt(pointer, files, version) {
  const p = { ...pointer, version, fgb: `boundaries-${version}.fgb`, idx: `boundaries-${version}.idx` };
  return { "boundaries.json": new TextEncoder().encode(JSON.stringify(p)), [p.fgb]: files[pointer.fgb], [p.idx]: files[pointer.idx] };
}

test("a new build out while a page holds the old pointer (its files deleted): the pointer is read again", async () => {
  const { pointer, files, opts, set, asked } = fresh();
  assert.equal((await boundaryOf("r1", opts)).properties.name, "Square");
  set(rebuilt(pointer, files, "bbbbbbbbbbbbbbbb"));
  asked.length = 0;
  assert.equal((await boundaryOf("r4", opts)).properties.name, "East");
  assert.equal(asked.filter(([name]) => name === "boundaries.json").length, 1, "read again once");
  assert.ok(asked.some(([name]) => name.includes("bbbbbbbbbbbbbbbb")), "from the new build");
});

test("bytes that aren't the place asked for (an index and file out of step): an error, not another place's outline", async () => {
  const { pointer, files, opts, set, asked } = fresh();
  // r1's line pointing at r4's bytes.
  const lines = new TextDecoder().decode(files[pointer.idx]).split("\n");
  const r4 = lines.find((l) => l.startsWith("r4\t")).split("\t");
  const idx = new TextEncoder().encode(lines.map((l) => (l.startsWith("r1\t") ? ["r1", r4[1], r4[2]].join("\t").padEnd(l.length, " ") : l)).join("\n"));
  set({ ...files, [pointer.idx]: idx });
  await assert.rejects(boundaryOf("r1", opts), /r1 read as r4/);
  assert.equal(asked.filter(([name]) => name === "boundaries.json").length, 2, "the pointer read again before giving up");
});

test("the file's header is in the pointer: a lookup is the pointer, a page of the id index and the feature", async () => {
  const { pointer, files, opts, asked } = fresh();
  assert.deepEqual(Buffer.from(pointer.header, "base64"), Buffer.from(files[pointer.fgb].subarray(0, pointer.headerBytes)));
  assert.equal((await boundaryOf("r4", opts)).properties.name, "East");
  assert.deepEqual(asked.map(([name]) => name), ["boundaries.json", pointer.idx, pointer.fgb]);
  assert.notEqual(asked[2][1], 0, "not the header");
});

test("a pointer without the header (builds before it had one): the header read from the file, not the spatial index after it (40 MB in the real one)", async () => {
  const { pointer, files, opts, set, asked } = fresh();
  const { header, ...older } = pointer;
  set({ ...files, "boundaries.json": new TextEncoder().encode(JSON.stringify(older)) });
  assert.equal((await boundaryOf("r4", opts)).properties.name, "East");
  const [first] = asked.filter(([name]) => name === pointer.fgb);
  assert.equal(first[1], 0);
  assert.ok(first[2] + 1 < pointer.featuresStart, `read ${first[2] + 1} bytes; the features start at ${pointer.featuresStart}`);
});

test("a server that ignores Range is refused, not downloaded whole", async () => {
  const { files } = boundaryFiles();
  const fetch = async (url) => new Response(files[String(url).split("/").pop()] ?? "", { status: 200 });
  await assert.rejects(boundaryOf("r1", { fetch, base: "http://norange/" }), /no byte ranges/);
});

// ---- the published file: a few reads by range ----

test("live: Kitchener's outline, parents and neighbours", async () => {
  const f = await boundaryOf("r2062153");
  assert.equal(f.properties.name, "Kitchener");
  assert.match(f.geometry.type, /Polygon/);
  assert.equal(typeof f.properties.tags, "object");
  const parents = await parentsOf("r2062153");
  assert.deepEqual(parents.map((p) => [p.osm, p.kind]).slice(0, 1), [["r2062151", "county"]], "in the Region of Waterloo");
  const waterloo = (await neighboursOf("r2062153")).find((p) => p.osm === "r2062154");
  assert.equal(waterloo?.name, "Waterloo");
  // Its box and centre: around Waterloo, the centre inside the box.
  const [w, s, e, n] = waterloo.bbox, [x, y] = waterloo.centre;
  assert.ok(w < -80.5 && e > -80.5 && s < 43.47 && n > 43.47, String(waterloo.bbox));
  assert.ok(w < x && x < e && s < y && y < n, String(waterloo.centre));
});

test("live: Canada's children include its provinces", async () => {
  const regions = (await childrenOf("r1428125")).filter((p) => p.kind === "region").map((p) => p.name);
  for (const name of ["Ontario", "Québec", "British Columbia", "Manitoba"]) assert.ok(regions.includes(name), regions.join(", "));
});

test("live: by Wikidata item (Kitchener, Q200166)", async () => {
  const f = await boundaryOf("Q200166");
  assert.equal(f.properties.osm, "r2062153");
  assert.ok(Array.isArray(f.properties.alternatives));
});

test("the pointer's address", () => {
  assert.equal(BOUNDARIES, "https://files.furfle.com/site/boundaries/");
});
