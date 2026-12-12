// bin/places.mjs: each command, run as a process, against a local
// server of the test boundary file and a small place index.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { execFile } from "node:child_process";
import { boundaryIndex } from "../tools/boundaries.mjs";
import { build } from "../src/prefixshards/build.js";
import { PLACE_FORMAT, placeKey, placeScore } from "../src/places.js";

const CLI = new URL("../bin/places.mjs", import.meta.url).pathname;
const FIXTURE = new URL("./fixtures/boundaries-sample.fgb", import.meta.url).pathname;

// The fixture, with Q10 drawn twice (County, best, then Township), as in test/boundaries-read.test.mjs.
const { pointer, idx } = boundaryIndex(FIXTURE, {
  items: [
    { wikidata: "Q10", osm: "r8", kind: "county", admin_level: 6 },
    { wikidata: "Q10", osm: "r10", kind: "localadmin", admin_level: 8 },
  ],
});
const line = (osm, name, kind, context, [w, s, width, height], q, p) => [osm, name, kind, context, [w, s, width, height].join(","), q, p].join("\t");
const places = build([line("r1", "Square", 8, "Région à accents", [0, 0, 1, 1], 50, 40), line("r4", "East", 9, "Région à accents", [1, 0, 1, 1], 30, 30)], {
  meta: { format: PLACE_FORMAT },
  keyOf: placeKey,
  scoreOf: placeScore,
});

let server, base;
before(async () => {
  server = createServer((req, res) => {
    const name = req.url.split("/").pop();
    const files = { "boundaries.json": JSON.stringify(pointer), [pointer.fgb]: readFileSync(FIXTURE), [pointer.idx]: idx, "places.bin": places, "latest.json": JSON.stringify({ url: `${base}places.bin` }) };
    const body = files[name];
    if (!body) return res.writeHead(404).end();
    const bytes = Buffer.from(body);
    const m = /bytes=(\d+)-(\d+)/.exec(req.headers.range || "");
    if (!m) return res.writeHead(200).end(bytes);
    const part = bytes.subarray(+m[1], Math.min(+m[2] + 1, bytes.length));
    res.writeHead(206, { "content-range": `bytes ${m[1]}-${+m[1] + part.length - 1}/${bytes.length}` }).end(part);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${server.address().port}/`;
});
after(() => server.close());

// Runs the CLI: { code, out, err }.
function run(args) {
  return new Promise((resolve) => {
    execFile(process.execPath, [CLI, ...args, "--boundaries", base, "--places", `${base}latest.json`], (err, out, errOut) =>
      resolve({ code: err ? err.code : 0, out, err: errOut }),
    );
  });
}

test("boundary: one id, a Feature on one line", async () => {
  const { code, out } = await run(["boundary", "r1"]);
  assert.equal(code, 0);
  assert.equal(out.trim().split("\n").length, 1);
  const f = JSON.parse(out);
  assert.deepEqual([f.type, f.properties.osm, f.properties.name, f.geometry.type], ["Feature", "r1", "Square", "Polygon"]);
});

test("boundary: several ids, a FeatureCollection; one not found exits 1, the rest printed", async () => {
  const { code, out, err } = await run(["boundary", "r1", "r4", "r999"]);
  assert.equal(code, 1);
  const c = JSON.parse(out);
  assert.equal(c.type, "FeatureCollection");
  assert.deepEqual(c.features.map((f) => f.properties.osm), ["r1", "r4"]);
  assert.match(err, /r999: not found/);
  // Comma-separated too.
  assert.deepEqual(JSON.parse((await run(["boundary", "r1,r4", "Q10"])).out).features.map((f) => f.properties.osm), ["r1", "r4", "r8"]);
});

test("boundary: a Wikidata item, its best outline; --kind for another", async () => {
  assert.equal(JSON.parse((await run(["boundary", "Q10"])).out).properties.osm, "r8");
  const town = JSON.parse((await run(["boundary", "Q10", "--kind", "localadmin"])).out);
  assert.deepEqual([town.properties.osm, town.properties.alternatives.map((a) => a.osm)], ["r10", ["r8"]]);
  const none = await run(["boundary", "Q10", "--kind", "country"]);
  assert.deepEqual([none.code, none.out], [1, ""]);
});

test("parents, children, neighbours: summaries", async () => {
  assert.deepEqual(JSON.parse((await run(["parents", "w7"])).out).map((p) => p.osm), ["r10", "r8", "r3"]);
  assert.deepEqual(JSON.parse((await run(["children", "r3"])).out).map((p) => [p.osm, p.name]), [["r1", "Square"], ["r4", "East"]]);
  const [east] = JSON.parse((await run(["neighbours", "r1"])).out);
  assert.deepEqual(Object.keys(east), ["osm", "name", "kind", "bbox", "centre"]);
  const none = await run(["neighbours", "n5"]);
  assert.deepEqual([none.code, none.err.trim()], [1, "places: n5: not found"]);
});

test("search: places, best first", async () => {
  const { code, out, err } = await run(["search", "squ"]);
  assert.equal(code, 0, err);
  assert.deepEqual(JSON.parse(out).map((p) => [p.osm, p.name]), [["r1", "Square"]]);
  assert.deepEqual(JSON.parse((await run(["search", "east", "--limit", "1"])).out).map((p) => p.osm), ["r4"]);
  assert.deepEqual(JSON.parse((await run(["search", "zz"])).out), []);
});

test("usage: help, and bad usage exits 2", async () => {
  const help = await run(["--help"]);
  assert.equal(help.code, 0);
  assert.match(help.out, /places boundary <id>/);
  assert.match(help.out, /OpenStreetMap contributors/);
  for (const args of [["frobnicate"], ["search"], ["boundary"], ["parents", "r1", "r4"], ["search", "x", "--near", "nope"]]) {
    const r = await run(args);
    assert.equal(r.code, 2, args.join(" "));
    assert.match(r.err, /^places: /);
  }
});
