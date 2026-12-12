// bin/places.mjs: each command, run as a process, against a local
// server of the test boundary file and a small place index.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
// What the server serves, by name (a test may change it: a new build out), and what it was asked for.
const served = () => ({ "boundaries.json": JSON.stringify(pointer), [pointer.fgb]: readFileSync(FIXTURE), [pointer.idx]: idx, "places.bin": places, "latest.json": JSON.stringify({ url: `${base}places.bin` }) });
let files;
const asked = [];
before(async () => {
  server = createServer((req, res) => {
    const name = req.url.split("/").pop();
    asked.push(name);
    const body = (files ??= served())[name];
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

// Runs the CLI: { code, out, err, lines: out's lines, parsed }; with its
// pointer cache in `cache` (a new folder each run unless given).
const folders = [];
const folder = () => (folders.push(mkdtempSync(join(tmpdir(), "places-cache-"))), folders.at(-1));
after(() => folders.forEach((f) => rmSync(f, { recursive: true, force: true })));
function run(args, { cache = folder() } = {}) {
  return new Promise((resolve) => {
    const env = { ...process.env, XDG_CACHE_HOME: cache };
    execFile(process.execPath, [CLI, ...args, "--boundaries", base, "--places", `${base}latest.json`], { env }, (err, out, errOut) =>
      resolve({ code: err ? err.code : 0, out, err: errOut, get lines() { return out.split("\n").filter(Boolean).map((l) => JSON.parse(l)); } }),
    );
  });
}
const osm = (r) => r.lines.map((x) => x.properties?.osm ?? x.osm);

test("boundary: a GeoJSON Feature a line", async () => {
  const { code, lines } = await run(["boundary", "r1"]);
  assert.equal(code, 0);
  assert.equal(lines.length, 1);
  const [f] = lines;
  assert.deepEqual([f.type, f.properties.osm, f.properties.name, f.geometry.type], ["Feature", "r1", "Square", "Polygon"]);
});

test("boundary: several ids, a Feature each in the order given; one not found exits 1, the rest printed", async () => {
  const r = await run(["boundary", "r4", "r999", "r1"]);
  assert.equal(r.code, 1);
  assert.deepEqual(osm(r), ["r4", "r1"]);
  assert.ok(r.lines.every((f) => f.type === "Feature"));
  assert.match(r.err, /r999: not found/);
  // Comma-separated too.
  assert.deepEqual(osm(await run(["boundary", "r1,r4", "Q10"])), ["r1", "r4", "r8"]);
});

test("boundary: a Wikidata item, its best outline; --kind for another", async () => {
  assert.deepEqual(osm(await run(["boundary", "Q10"])), ["r8"]);
  const [town] = (await run(["boundary", "Q10", "--kind", "localadmin"])).lines;
  assert.deepEqual([town.properties.osm, town.properties.alternatives.map((a) => a.osm)], ["r10", ["r8"]]);
  const none = await run(["boundary", "Q10", "--kind", "country"]);
  assert.deepEqual([none.code, none.out], [1, ""]);
});

test("parents, children, neighbours: a summary a line", async () => {
  assert.deepEqual(osm(await run(["parents", "w7"])), ["r10", "r8", "r3"]);
  assert.deepEqual((await run(["children", "r3"])).lines.map((p) => [p.osm, p.name]), [["r1", "Square"], ["r4", "East"]]);
  const neighbours = await run(["neighbours", "r1"]);
  assert.equal(neighbours.out.trim().split("\n").length, 1);
  assert.deepEqual(Object.keys(neighbours.lines[0]), ["osm", "name", "kind", "bbox", "centre"]);
  // None: no lines, and found (exit 0); no boundary: exit 1.
  assert.deepEqual(await run(["neighbours", "r8"]).then((r) => [r.code, r.out]), [0, ""]);
  const none = await run(["neighbours", "n5"]);
  assert.deepEqual([none.code, none.err.trim()], [1, "places: n5: not found"]);
});

test("search: a place a line, best first", async () => {
  const { code, err, lines } = await run(["search", "squ"]);
  assert.equal(code, 0, err);
  assert.deepEqual(lines.map((p) => [p.osm, p.name]), [["r1", "Square"]]);
  assert.deepEqual(osm(await run(["search", "east", "--limit", "1"])), ["r4"]);
  assert.deepEqual(await run(["search", "zz"]).then((r) => [r.code, r.out]), [0, ""]);
});

test("pointer cache: a second run asks for neither pointer", async () => {
  const cache = folder();
  asked.length = 0;
  await run(["boundary", "r1"], { cache });
  await run(["search", "squ"], { cache });
  assert.deepEqual(asked.filter((n) => n.endsWith(".json")), ["boundaries.json", "latest.json"]);
  asked.length = 0;
  assert.deepEqual(osm(await run(["boundary", "r4"], { cache })), ["r4"]);
  assert.deepEqual(osm(await run(["search", "eas"], { cache })), ["r4"]);
  assert.deepEqual(asked.filter((n) => n.endsWith(".json")), []);
  assert.equal(readdirSync(join(cache, "places")).length, 2);
});

test("pointer cache: one kept more than a day is asked for again", async () => {
  const cache = folder();
  await run(["boundary", "r1"], { cache });
  const [kept] = readdirSync(join(cache, "places"));
  const file = join(cache, "places", kept);
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), at: Date.now() - 25 * 3600e3 }));
  asked.length = 0;
  await run(["boundary", "r1"], { cache });
  assert.deepEqual(asked.filter((n) => n.endsWith(".json")), ["boundaries.json"]);
});

test("pointer cache: a kept pointer naming files since deleted (a new build out) is asked for again, and the run works", async () => {
  const cache = folder();
  await run(["boundary", "r1"], { cache });
  await run(["search", "squ"], { cache });
  // A new build: other names, the old files gone.
  const now = served();
  const v = "bbbbbbbbbbbbbbbb";
  const next = { ...pointer, version: v, fgb: `boundaries-${v}.fgb`, idx: `boundaries-${v}.idx` };
  files = {
    "boundaries.json": JSON.stringify(next), [next.fgb]: now[pointer.fgb], [next.idx]: now[pointer.idx],
    "places-new.bin": places, "latest.json": JSON.stringify({ url: `${base}places-new.bin` }),
  };
  try {
    asked.length = 0;
    const r = await run(["boundary", "r4"], { cache });
    assert.deepEqual([r.code, osm(r)], [0, ["r4"]], r.err);
    const s = await run(["search", "eas"], { cache });
    assert.deepEqual([s.code, osm(s)], [0, ["r4"]], s.err);
    assert.deepEqual(asked.filter((n) => n.endsWith(".json")), ["boundaries.json", "latest.json"], "each asked for once");
    // And kept: the next run asks for neither.
    asked.length = 0;
    await run(["boundary", "r1"], { cache });
    assert.deepEqual(asked.filter((n) => n.endsWith(".json")), []);
  } finally {
    files = undefined;
  }
});

test("pointer cache: a folder it can't write to is no matter", async () => {
  const cache = folder();
  writeFileSync(join(cache, "places"), "a file, not a folder");
  const r = await run(["boundary", "r1"], { cache });
  assert.deepEqual([r.code, osm(r)], [0, ["r1"]]);
});

test("--stats: the requests made and KB read, on stderr; pointers from the cache said so", async () => {
  const cache = folder();
  // The pointer (with the file's header in it), a page of the id index, the feature.
  const first = await run(["boundary", "r1", "--stats"], { cache });
  assert.match(first.err, /^places: 3 requests, \d+\.\d KB\n$/);
  assert.deepEqual(osm(first), ["r1"], "stdout as without");
  const again = await run(["boundary", "r4", "--stats"], { cache });
  assert.match(again.err, /^places: 2 requests, \d+\.\d KB; 1 pointer from the cache\n$/);
  // Not without it.
  assert.equal((await run(["boundary", "r1"], { cache })).err, "");
});

test("output read no further (| head): no error", async () => {
  // (More than a pipe holds, so writes go on after head has gone.)
  const ids = Array(400).fill("r3").join(",");
  const cmd = `"${process.execPath}" "${CLI}" boundary ${ids} --boundaries ${base} | head -c 1`;
  const r = await new Promise((resolve) => execFile("sh", ["-c", `${cmd}; echo " $?"`], { env: { ...process.env, XDG_CACHE_HOME: folder() } }, (err, out, errOut) => resolve({ out, err: errOut })));
  assert.equal(r.err, "");
  assert.match(r.out, /^\{ 0\n$/);
});

test("usage: help, and bad usage exits 2", async () => {
  const help = await run(["--help"]);
  assert.equal(help.code, 0);
  assert.match(help.out, /places boundary <id>/);
  assert.match(help.out, /OpenStreetMap contributors/);
  assert.match(help.out, /jq -s/);
  for (const args of [["frobnicate"], ["search"], ["boundary"], ["parents", "r1", "r4"], ["search", "x", "--near", "nope"]]) {
    const r = await run(args);
    assert.equal(r.code, 2, args.join(" "));
    assert.match(r.err, /^places: /);
  }
});
