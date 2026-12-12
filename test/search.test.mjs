// searchPlaces (src/search.js): on a small fake index, then on the
// published one (test/live-index.mjs).

import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "../src/prefixshards/build.js";
import { PLACE_FORMAT, IDS_FORMAT, PLACES, idKey, placeKey, placeScore } from "../src/places.js";
import { searchPlaces, placeOf } from "../src/search.js";
import { execFileSync } from "node:child_process";
import { liveIndexFetch } from "./live-index.mjs";

// An index line (src/places.js): its box as w,s,width,height.
const r3 = (x) => Math.round(x * 1e3) / 1e3;
const line = (osm, name, kind, context, [w, s, e, n], q, p) => [osm, name, kind, context, [w, s, r3(e - w), r3(n - s)].join(","), q, p].join("\t");
const FAKE = [
  line("r1", "Waterloo", 8, "Ontario, Canada", [-80.6, 43.4, -80.5, 43.5], 57, 50),
  line("r2", "Waterloo", 9, "Wallonie, Belgique", [4.3, 50.6, 4.4, 50.7], 60, 45),
  line("r3", "Waterloo", 9, "Québec, Canada", [-72.6, 45.3, -72.5, 45.4], 40, 35),
  line("r4", "Wallaceburg", 9, "Ontario, Canada", [-82.4, 42.5, -82.3, 42.6], 33, 40),
  line("r5", "St. Albert", 8, "Alberta, Canada", [-113.7, 53.6, -113.5, 53.7], 47, 45),
  line("r6", "UBC Vancouver", 13, "Electoral Area A, British Columbia, Canada", [-123.26, 49.24, -123.22, 49.28], 50, 25),
  line("r6", "UBCV", 13, "Electoral Area A, British Columbia, Canada", [-123.26, 49.24, -123.22, 49.28], 50, 25),
  line("r10", "Paris", 8, "Île-de-France, France", [2.2, 48.8, 2.5, 48.9], 83, 60),
  line("r11", "Paris", 8, "Île-de-France, France", [2.2, 48.8, 2.5, 48.9], 67, 60),
  line("n12", "Paris", 9, "Texas, United States", [-95.6, 33.6, -95.4, 33.7], 40, 45),
  line("r20", "Annex", 16, "Toronto, Ontario, Canada", [-79.42, 43.66, -79.39, 43.68], 0, 0),
  line("r21", "The Hague", 8, "South Holland, Netherlands", [4.2, 52.0, 4.4, 52.1], 67, 50),
  // Listed under its English name, and its local name showing the English one.
  line("r30", "Munich", 8, "Bavaria, Germany", [11.36, 48.06, 11.72, 48.25], 60, 60) + "\tQ1726",
  line("r30", "München", 8, "Bavaria, Germany", [11.36, 48.06, 11.72, 48.25], 60, 60) + "\tQ1726\tMunich",
];
const FAKE_INDEX = build(FAKE, { meta: { format: PLACE_FORMAT }, keyOf: placeKey, scoreOf: placeScore });
// The id file: each place under its id and Wikidata item (tools/place-index.mjs idLines).
const FAKE_IDS = build(
  [...new Map(FAKE.filter((l) => !l.split("\t")[8]).map((l) => [l.split("\t")[0], l])).values()].flatMap((l) => {
    const [osm, , , , , , , q] = l.split("\t");
    return [`${osm}\t${l}`, ...(q ? [`${q}\t${l}`] : [])];
  }),
  { meta: { format: IDS_FORMAT }, keyOf: idKey, scoreOf: () => 0 },
);
let fetched = [];
// Serves the pointer at any *.json URL (old.json: one from before id files), and the files by range.
const fakeFetch = async (url, init) => {
  fetched.push(url);
  if (url.endsWith("old.json")) return new Response(JSON.stringify({ url: "fake.bin" }));
  if (url.endsWith(".json")) return new Response(JSON.stringify({ url: "fake.bin", ids: "ids.bin" }));
  const [a, b] = init.headers.Range.slice(6).split("-").map(Number);
  return new Response((url === "ids.bin" ? FAKE_IDS : FAKE_INDEX).slice(a, b + 1), { status: 206 });
};
const search = (q, opts = {}) => searchPlaces(q, { fetch: fakeFetch, index: `fake${Math.random()}.json`, ...opts });
const ids = async (q, opts) => (await search(q, opts)).map((p) => p.osm);

test("placeOf: a place by its OSM id or Wikidata item", async () => {
  const opts = { fetch: fakeFetch, index: `fake${Math.random()}.json` };
  const munich = await placeOf("Q1726", opts);
  assert.deepEqual([munich.osm, munich.name, munich.context, munich.wikidata], ["r30", "Munich", "Bavaria, Germany", "Q1726"]);
  assert.deepEqual(await placeOf("r30", opts), munich);
  assert.equal((await placeOf("q1726", opts)).osm, "r30");
  assert.equal((await placeOf("n12", opts)).context, "Texas, United States");
  // Not r10's neighbours by id (r1, r11), nor what isn't an id.
  assert.equal((await placeOf("r1", opts)).name, "Waterloo");
  assert.equal(await placeOf("r9", opts), null);
  assert.equal(await placeOf("Q9", opts), null);
  assert.equal(await placeOf("Waterloo", opts), null);
  assert.equal(await placeOf("", opts), null);
});

test("placeOf: a pointer from before id files is an error, not 'no such place'", async () => {
  await assert.rejects(placeOf("r1", { fetch: fakeFetch, index: `fake${Math.random()}old.json` }), /names no id file/);
});

test("prefix search, ranked by QRank", async () => {
  assert.deepEqual(await ids("wat"), ["r2", "r1", "r3"]);
  assert.deepEqual(await ids("wal"), ["r4"]);
});

test("words after the name narrow by context, abbreviated or not", async () => {
  assert.deepEqual(await ids("waterloo qu"), ["r3"]);
  assert.deepEqual(await ids("waterloo ontario"), ["r1"]);
  assert.deepEqual(await ids("waterloo on"), ["r1"]);
  assert.deepEqual(await ids("waterloo, qc"), ["r3"]);
  assert.deepEqual(await ids("paris tx"), ["n12"]);
  assert.deepEqual(await search("waterloo texas"), []);
});

test("near favours nearby places", async () => {
  assert.equal((await ids("waterloo", { near: [-80.49, 43.45] }))[0], "r1");
  assert.equal((await ids("waterloo", { near: [4.35, 50.85] }))[0], "r2");
});

test("within keeps only places near a box, before the limit", async () => {
  const ontario = { bbox: [-81, 43, -80, 44], km: 50 };
  assert.deepEqual(await ids("waterloo", { within: ontario, limit: 1 }), ["r1"]);
});

test("a place found under two of its names comes once; different places that look alike both come", async () => {
  assert.deepEqual(await ids("ubc"), ["r6"]);
  assert.deepEqual(await ids("paris"), ["r10", "r11", "n12"]);
});

test("spaces and punctuation don't matter: st albert, stalbert", async () => {
  assert.deepEqual(await ids("stalbert"), ["r5"]);
  assert.deepEqual(await ids("st albert"), ["r5"]);
  assert.deepEqual(await ids("st. albert alberta"), ["r5"]);
});

test("a leading 'the' may or may not be in the name: the Annex, the Hague", async () => {
  assert.deepEqual((await search("the annex")).map((p) => [p.name, p.kind]), [["Annex", "district"]]);
  assert.deepEqual((await search("the annex toronto")).map((p) => p.name), ["Annex"]);
  assert.deepEqual((await search("the hague")).map((p) => p.name), ["The Hague"]);
  assert.deepEqual((await search("the")).map((p) => p.name), ["The Hague"]);
});

test("one letter waits; unknown prefixes are empty; the index is read once", async () => {
  fetched = [];
  assert.deepEqual(await search("w"), []);
  assert.deepEqual(fetched, []);
  assert.deepEqual(await search("zz"), []);
  fetched = [];
  await search("wat", { index: "cache-test.json" });
  await search("waterl", { index: "cache-test.json" });
  assert.deepEqual(fetched.filter((u) => u.endsWith(".json")), ["cache-test.json"]);
  assert.equal(fetched.length, 2); // the pointer, then one read: this index is one block
});

test("a place found by another of its names has its own name, and the one matched", async () => {
  const [p] = await search("munchen");
  assert.deepEqual([p.osm, p.name, p.matched, p.wikidata], ["r30", "Munich", "München", "Q1726"]);
  const [q] = await search("munich");
  assert.deepEqual([q.osm, q.name, q.matched], ["r30", "Munich", undefined]);
  assert.equal((await search("mun")).filter((x) => x.osm === "r30").length, 1);
});

test("adjust adds to a place's score, and knows which places are named in full", async () => {
  const calls = [];
  // Belgium's Waterloo down, so Ontario's comes first.
  const adjust = (p, ctx) => {
    calls.push(ctx);
    return p.osm === "r2" ? -100 : 0;
  };
  assert.deepEqual(await ids("waterloo", { adjust }), ["r1", "r3", "r2"]);
  assert.equal(calls[0].query, "waterloo");
  assert.deepEqual(calls[0].exact.map((p) => p.osm).sort(), ["r1", "r2", "r3"]);
  assert.deepEqual((await search("wat", { adjust: (p, { exact }) => (calls.push(exact), 0) })).length, 3);
  assert.deepEqual(calls.at(-1), []);
});

test("filter keeps the places it accepts, before the limit", async () => {
  assert.deepEqual(await ids("waterloo", { filter: (p) => p.kind === "town", limit: 1 }), ["r2"]);
  assert.deepEqual(await ids("waterloo", { filter: (p) => p.context.endsWith("Canada") }), ["r1", "r3"]);
  // It sees places as returned: Munich by its own name, found as München.
  const seen = [];
  await search("munchen", { filter: (p) => (seen.push([p.name, p.matched]), true) });
  assert.deepEqual(seen, [["Munich", "München"]]);
});

// ---- the published index ----

const live = liveIndexFetch();
const top = async (q, near) => (await searchPlaces(q, { fetch: live, near }))[0];

test("live: two letters suggest big cities, not tiny places of that name", async () => {
  const TORONTO = [-79.38, 43.65];
  assert.equal((await top("san")).name, "San Francisco"); // not San, Mali
  assert.equal((await top("to", TORONTO)).name, "Toronto"); // not Tô, Burkina Faso
  assert.equal((await top("ha", TORONTO)).name, "Hamilton"); // nearby, not Hå, Norway
  assert.ok((await searchPlaces("ch", { fetch: live, limit: 4 })).some((p) => p.name === "Chicago"));
  // Typed in full, a country or a short name is found.
  assert.equal((await top("malaysia")).kind, "country");
  assert.equal((await top("bonn", [13.4, 52.52])).name, "Bonn");
});

test("live: well-known places come first", async () => {
  assert.equal((await top("kitchener")).osm, "r2062153");
  assert.equal((await top("region of waterloo")).osm, "r2062151");
  assert.equal((await top("waterloo", [-80.49, 43.45])).osm, "r2062154");
  assert.equal((await top("toronto")).osm, "r324211");
  assert.equal((await top("canada")).kind, "country");
  assert.equal((await top("texas")).context, "United States");
});

test("live: a boundary with a city's Wikidata item takes its name (Greater London is London)", async () => {
  const london = await top("london", [-0.1, 51.5]);
  assert.deepEqual([london.osm, london.name, london.context], ["r175342", "London", "England, United Kingdom"]);
  assert.equal((await top("greater london")).osm, "r175342");
});

test("live: point-only cities are included (Copenhagen)", async () => {
  const cph = await top("copenhagen", [12.57, 55.68]);
  assert.match(cph.osm, /^n/);
  assert.equal(cph.context, "Capital Region of Denmark, Denmark");
  const [w, s, e, n] = cph.bbox;
  assert.ok(w < 12.57 && e > 12.57 && s < 55.68 && n > 55.68);
});

test("live: places named 'Municipality of …' are found by their short name (Jasper, Alberta)", async () => {
  const all = await searchPlaces("jasper", { fetch: live });
  assert.ok(all.some((p) => p.osm === "r6282024" && p.name === "Jasper"));
  assert.equal((await top("jasper", [-117.6, 53.4])).osm, "r6282024");
  // From far away it's among the first few: the boundary has no population, so it takes the town point's.
  const fromOntario = await searchPlaces("jasper", { fetch: live, near: [-80.48, 43.43] });
  assert.ok(fromOntario.slice(0, 3).some((p) => p.osm === "r6282024"));
  assert.equal((await top("jasper alberta")).osm, "r6282024");
  assert.equal((await top("municipality of jasper")).osm, "r6282024");
  // The Region of Waterloo doesn't become a second "Waterloo".
  assert.ok(!(await searchPlaces("waterloo", { fetch: live, limit: 50 })).some((p) => p.osm === "r2062151"));
});

test("live: Estonian villages, whose boundary is \"<name> küla\", are found by their name", async () => {
  const hit = await top("sagadi");
  assert.deepEqual([hit?.name, hit?.context], ["Sagadi", "Estonia"]);
  assert.equal((await top("sagadi küla"))?.osm, hit.osm);
});

test("live: a filter for countries and regions finds them from two letters", async () => {
  const admin = (p) => ["country", "region"].includes(p.kind);
  assert.equal((await searchPlaces("ca", { fetch: live, filter: admin }))[0]?.name, "Canada");
  assert.equal((await searchPlaces("on", { fetch: live, filter: admin }))[0]?.name, "Ontario");
});

test("live: ski areas, universities and parks are places", async () => {
  const ski = await top("whistler blackcomb");
  assert.deepEqual([ski?.osm, ski?.kind], ["w474288286", "ski_area"]);
  assert.equal((await top("ubc", [-123.1, 49.26]))?.osm, "r1424987"); // by its alt_name, UBC Vancouver
  assert.equal((await top("high park", [-79.38, 43.65]))?.osm, "w14344414");
  assert.equal((await top("banff")).kind, "town");
});

test("the pointer's address", () => {
  assert.equal(PLACES, "https://files.furfle.com/site/places/latest.json");
});

test("live: placeOf by Wikidata item and OSM id", { skip: !JSON.parse(execFileSync("curl", ["-sSf", "-H", "Cache-Control: no-cache", PLACES], { encoding: "utf8" })).ids && "the published index has no id file yet" }, async () => {
  const kitchener = await placeOf("Q200166");
  assert.deepEqual([kitchener.osm, kitchener.name, kitchener.context], ["r2062153", "Kitchener", "Ontario, Canada"]);
  assert.equal((await placeOf("r2062153")).wikidata, "Q200166");
  assert.match((await placeOf("Q1748")).osm, /^n/, "Copenhagen, known only as a point");
});
