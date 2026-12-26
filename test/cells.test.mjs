// The cell file (src/cells.js, tools/place-index.mjs cellFile) and a region's
// own place index from it (src/region.js).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cellOf, linesIn, meets } from "../src/cells.js";
import { regionIndex } from "../src/region.js";
import { searchPlaces } from "../src/search.js";
import { openPlaces } from "../src/places.js";
import { buildIndex, cellFile, placeLine, writeIndex } from "../tools/place-index.mjs";

const line = (osm, name, [w, s, e, n], kind = "town") => placeLine({ osm, name, kind, context: "", bbox: [w, s, e, n], qrank: 1e4, population: 1e4 });

// Files by URL, served by range as the bucket does; counts the bytes sent.
function host(files) {
  const sent = { bytes: 0 };
  const fetch = async (url, init) => {
    const body = files[url];
    if (!body) return new Response("", { status: 404 });
    const m = /^bytes=(\d+)-(\d+)$/.exec(init?.headers?.Range ?? "");
    if (!m) return new Response(body);
    const a = Number(m[1]), part = body.subarray(a, Math.min(Number(m[2]) + 1, body.length));
    sent.bytes += part.length;
    return new Response(part, { status: 206, headers: { "content-range": `bytes ${a}-${a + part.length - 1}/${body.length}` } });
  };
  return { fetch, sent };
}

test("a place goes in the cell of its box's centre, at the zoom its box fits", () => {
  // A small town on the prime meridian: a small cell, not the world's
  // (cells of 1.4 degrees: row 100 holds 51.48 N, column 128 0.0 E).
  assert.deepEqual(cellOf(line("r1", "Greenwich", [-0.01, 51.47, 0.01, 51.49]), 8), { zoom: 8, number: 100 * 256 + 128 });
  // A country: a cell as big as it.
  assert.equal(cellOf(line("r2", "Canada", [-141, 41.7, -52.6, 83.1], "country"), 8).zoom, 2);
  // Bigger than any cell but the world.
  assert.deepEqual(cellOf(line("r3", "Russia", [-180, 41.2, 180, 81.9], "country"), 8), { zoom: 0, number: 0 });
});

test("a region's lines are those whose box meets it, however big", async () => {
  // Random boxes, small to continent-sized, all over; read back for random
  // regions, against every line checked by hand.
  let seed = 7;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const lines = [];
  for (let i = 0; i < 3000; i++) {
    const size = 10 ** (rand() * 4 - 3) * 40;
    const w = -180 + rand() * (360 - size), s = -90 + rand() * Math.max(0, 180 - size);
    lines.push(line(`n${i}`, `Place ${i}`, [w, s, w + size, Math.min(90, s + size)]));
  }
  const cells = cellFile(lines, { format: "places-1" }, { maxZoom: 6 });
  const { fetch } = host({ "https://h/cells.bin": cells.bytes });
  for (let i = 0; i < 40; i++) {
    const size = 10 ** (rand() * 3 - 2) * 20;
    const w = -180 + rand() * (360 - size), s = -90 + rand() * (180 - size);
    const box = [w, s, w + size, s + size];
    // gap 0: a request per run of cells side by side.
    const got = await linesIn("https://h/cells.bin", box, { fetch, gap: i % 2 ? 0 : 65536 });
    assert.deepEqual(got.lines, lines.filter((l) => meets(l, box)).sort(), `region ${box}`);
    assert.equal(got.meta.maxZoom, 6);
    // Two boxes, one far off or over the first: those that meet either, once.
    const two = [box, i % 3 ? [w / 2, s / 2, w / 2 + size, s / 2 + size] : [w, s, w + size / 2, s + size / 2]];
    const both = await linesIn("https://h/cells.bin", two, { fetch });
    assert.deepEqual(both.lines, lines.filter((l) => two.some((b) => meets(l, b))).sort(), `regions ${two}`);
  }
});

test("a region's own place index: its places, found as in the whole one", async () => {
  const lines = [
    line("r1", "Kitchener", [-80.56, 43.37, -80.4, 43.48], "city"),
    line("r2", "Waterloo", [-80.62, 43.43, -80.48, 43.53], "city"),
    line("r3", "Ontario", [-95.2, 41.7, -74.3, 56.9], "region"),
    line("r4", "Waterloo", [4.36, 50.7, 4.42, 50.74], "town"), // Belgium's
    line("r5", "Kitchener", [-117.4, 49.0, -117.3, 49.1], "village"), // BC's
  ];
  const index = buildIndex(lines, { source: "osm", timestamp: "2026-12-15T01:00:00Z" });
  const files = {
    "https://h/places/latest.json": new TextEncoder().encode(JSON.stringify({ url: `https://h/places/${index.name}`, cells: index.cells.name, source: "osm", timestamp: "2026-12-15T01:00:00Z" })),
    [`https://h/places/${index.cells.name}`]: index.cells.bytes,
  };
  const { fetch, sent } = host(files);
  const kw = [-80.62, 43.38, -80.38, 43.53];
  const r = await regionIndex(kw, { index: "https://h/places/latest.json", fetch });
  assert.equal(r.lines, 3);
  assert.match(r.name, /^places-[0-9a-f]{12}\.bin$/);
  assert.deepEqual(r.pointer, { url: r.name, source: "osm", timestamp: "2026-12-15T01:00:00Z", region: kw });
  assert.equal(r.read, sent.bytes);
  const opened = await openPlaces("x", { fetch: host({ x: r.bytes }).fetch });
  assert.deepEqual([opened.meta.region, opened.meta.lines, opened.meta.places, opened.meta.format], [kw, 3, 3, "places-1"]);

  files["https://h/kw/latest.json"] = new TextEncoder().encode(JSON.stringify({ url: "https://h/kw/places.bin" }));
  files["https://h/kw/places.bin"] = r.bytes;
  const search = async (q) => (await searchPlaces(q, { fetch, index: "https://h/kw/latest.json" })).map((p) => p.osm);
  assert.deepEqual(await search("waterloo"), ["r2"]);
  assert.deepEqual(await search("kitchener"), ["r1"]);
  assert.deepEqual(await search("ontario"), ["r3"]);

  // Of two boxes, Kitchener's and Belgium's: not what's between them.
  const two = [kw, [4.3, 50.6, 4.5, 50.8]], round = [-80.62, 43.38, 4.5, 50.8];
  const parts = await regionIndex(two, { index: "https://h/places/latest.json", fetch });
  assert.deepEqual([parts.lines, parts.pointer.region, parts.pointer.boxes], [4, round, two]);
  const apart = await openPlaces("x", { fetch: host({ x: parts.bytes }).fetch });
  assert.deepEqual([apart.meta.region, apart.meta.boxes, apart.meta.places], [round, two, 4]);
  // (One in a list: as it alone.)
  assert.deepEqual(await regionIndex([kw], { index: "https://h/places/latest.json", fetch }), r);
  await assert.rejects(regionIndex([], { index: "https://h/places/latest.json", fetch }), /no boxes/);

  // A pointer from before cell files: an error saying so.
  files["https://h/old.json"] = new TextEncoder().encode(JSON.stringify({ url: "https://h/places/x.bin" }));
  await assert.rejects(regionIndex(kw, { index: "https://h/old.json", fetch }), /names no cell file/);
});

test("the build writes the cell file beside the index, and the pointer names it", () => {
  const dir = mkdtempSync(join(tmpdir(), "cells-"));
  try {
    const index = buildIndex([line("r1", "Kitchener", [-80.56, 43.37, -80.4, 43.48], "city")], { source: "osm", timestamp: "t" });
    writeIndex(index, dir, { source: "osm", timestamp: "t" }, { upload: false });
    assert.deepEqual(readdirSync(dir).sort(), [index.cells.name, index.name, "places.json"].sort());
    assert.match(index.cells.name, /^cells-[0-9a-f]{12}\.bin$/);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, "places.json"), "utf8")), {
      url: `https://files.furfle.com/site/places/${index.name}`, cells: `https://files.furfle.com/site/places/${index.cells.name}`, source: "osm", timestamp: "t",
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
