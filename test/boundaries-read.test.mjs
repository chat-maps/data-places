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
// Tiny pages, so a lookup has more than one to pick from.
function boundaryFiles() {
  const { pointer, idx } = boundaryIndex(FIXTURE, { pageBytes: 64 });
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
  assert.deepEqual(f.properties.parents, ["r3"]);
  assert.deepEqual(f.properties.children, ["w2"]);
  assert.deepEqual(f.properties.neighbours, ["r4"]);
  assert.equal((await boundaryOf("w2", opts)).geometry.type, "MultiPolygon");
  assert.equal(await boundaryOf("r999", opts), null);
  assert.equal(await boundaryOf("n5", opts), null);
});

test("maxBytes: null for a feature bigger than that", async () => {
  const { opts } = fresh();
  assert.equal(await boundaryOf("r1", { ...opts, maxBytes: 10 }), null);
  assert.equal((await boundaryOf("r1", { ...opts, maxBytes: 1e6 })).properties.name, "Square");
});

test("parentsOf: nearest first; not read again once the feature has been", async () => {
  const { opts, asked } = fresh();
  assert.deepEqual(await parentsOf("w7", opts), ["r10", "r8", "r3"]);
  const before = asked.length;
  assert.deepEqual(await parentsOf("w7", opts), ["r10", "r8", "r3"]);
  assert.equal(asked.length, before);
  assert.deepEqual(await parentsOf("n5", opts), []);
});

test("neighboursOf: the features of the places next to it", async () => {
  const { opts } = fresh();
  const near = await neighboursOf("r1", opts);
  assert.deepEqual(near.map((f) => [f.properties.osm, f.properties.name]), [["r4", "East"]]);
  assert.equal(near[0].geometry.type, "Polygon");
  assert.deepEqual(await neighboursOf("r8", opts), []);
  assert.equal(await neighboursOf("n5", opts), null);
});

test("childrenOf: the features of the places whose nearest parent it is", async () => {
  const { opts } = fresh();
  assert.deepEqual((await childrenOf("r3", opts)).map((f) => [f.properties.osm, f.properties.name]), [["r1", "Square"], ["r4", "East"]]);
  assert.deepEqual((await childrenOf("r8", opts)).map((f) => f.properties.osm), ["r9", "r10"]);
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

test("opening the file reads its header, not the spatial index after it (40 MB in the real one)", async () => {
  const { pointer, opts, asked } = fresh();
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
  assert.ok((await parentsOf("r2062153")).includes("r2062151"), "in the Region of Waterloo");
  const near = await neighboursOf("r2062153");
  assert.ok(near.some((n) => n.properties.name === "Waterloo"), near.map((n) => n.properties.name).join(", "));
});

test("live: Canada's children include its provinces", async () => {
  const regions = (await childrenOf("r1428125")).filter((f) => f.properties.kind === "region").map((f) => f.properties.name_en || f.properties.name);
  for (const name of ["Ontario", "Quebec", "British Columbia", "Nunavut"]) assert.ok(regions.includes(name), regions.join(", "));
});

test("the pointer's address", () => {
  assert.equal(BOUNDARIES, "https://files.furfle.com/site/boundaries/");
});
