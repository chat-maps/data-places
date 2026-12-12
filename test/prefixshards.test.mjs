import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "../src/prefixshards/build.js";
import { open, normalize } from "../src/prefixshards/index.js";
import { toColumns, fromColumns, shardRange } from "../src/prefixshards/format.js";

// A server for bytes that honours Range (or not), logging each request.
function server(bytes, { ranges = true } = {}) {
  const log = [];
  const fetch = async (url, init) => {
    const m = /^bytes=(\d+)-(\d+)$/.exec(init?.headers?.Range ?? "");
    log.push(m ? [+m[1], +m[2]] : "all");
    if (!ranges || !m) return new Response(bytes);
    const a = +m[1];
    const b = Math.min(+m[2], bytes.length - 1);
    return new Response(bytes.slice(a, b + 1), { status: 206, headers: { "content-range": `bytes ${a}-${b}/${bytes.length}` } });
  };
  return { fetch, log };
}

// A seeded generator, so a failure can be rerun.
// A seeded random number generator (mulberry32).
function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

const rows = (list) => list.map(([key, score, data = key]) => ({ key, score, data }));
const order = (a, b) => b.score - a.score || (a.key < b.key ? -1 : a.key > b.key ? 1 : a.data < b.data ? -1 : a.data > b.data ? 1 : 0);

test("normalize", () => {
  assert.equal(normalize("St. Albert"), "stalbert");
  assert.equal(normalize("Zürich"), "zurich");
  assert.equal(normalize("東京都"), "東京都");
});

test("finds rows by a prefix of their key, best first", async () => {
  const file = build(rows([["Waterloo", 50], ["Waterloo", 20, "Waterloo, Iowa"], ["Waterford", 30], ["Kitchener", 40]]));
  const index = await open("x", server(file));
  const { records, complete } = await index.lookup("Water");
  assert.deepEqual(records.map((r) => r.text), ["Waterloo", "Waterford", "Waterloo, Iowa"]);
  assert.equal(complete, true);
  assert.deepEqual((await index.lookup("kitch")).records.map((r) => [r.key, r.score]), [["kitchener", 40]]);
  assert.deepEqual((await index.lookup("toronto")).records, []);
});

test("a query that runs past a key still finds it", async () => {
  const list = [["Jasper", 100], ["Ja", 1]];
  for (let i = 0; i < 400; i++) list.push([`Jasper ${String(i).padStart(3, "0")} Lake`, i]);
  const file = build(rows(list), { shardBytes: 256, summaryBytes: 1024, k: 3 });
  const { fetch, log } = server(file);
  const index = await open("x", { fetch, initialBytes: 16 });
  assert.ok(index.info.shards > 10);
  let before = log.length;
  // No key starts with the query; "Jasper" and "Ja" came with the contents
  // (they start later shards' first keys). The query's own shard: one request.
  assert.deepEqual((await index.lookup("jasper alberta")).records.map((r) => r.text), ["Jasper", "Ja"]);
  assert.equal(log.length - before, 1);
  before = log.length;
  const texts = (await index.lookup("jasper 01")).records.map((r) => r.text);
  assert.deepEqual([texts.length, texts[0], texts[1], texts.at(-1)], [12, "Jasper", "Jasper 019 Lake", "Ja"]);
  assert.equal(log.length - before, 1); // its shards, side by side
});

test("a big prefix reads its summary: the best rows, and those equal to it", async () => {
  const list = [["a", 0]];
  for (let i = 0; i < 2000; i++) list.push([`ab${i}`, i]);
  const file = build(rows(list), { shardBytes: 512, summaryBytes: 2048, k: 5 });
  const { fetch, log } = server(file);
  const index = await open("x", { fetch, initialBytes: 16 });
  const before = log.length;
  const { records, complete } = await index.lookup("a");
  assert.equal(complete, false);
  assert.deepEqual(records.map((r) => r.key), ["ab1999", "ab1998", "ab1997", "ab1996", "ab1995", "a"]);
  assert.equal(log.length - before, 1); // the summary, which holds the row "a" itself
  // The same rows under "a" and "ab": one summary, not two.
  assert.ok(index.summary.has("ab"));
  assert.equal(index.summary.get("a").offset, index.summary.get("ab").offset);
});

test("matches a brute-force search", async () => {
  const rand = random(7);
  const letters = "abcé ";
  const list = [];
  for (let i = 0; i < 3000; i++) {
    let key = "";
    for (let n = 1 + Math.floor(rand() * 7); n > 0; n--) key += letters[Math.floor(rand() * letters.length)];
    list.push([key, Math.floor(rand() * 1000), `${key}#${i}`]);
  }
  list.push(["😀a", 5], ["😀b", 6]);
  for (const opts of [{}, { shardBytes: 300, summaryBytes: 900, k: 20 }, { shardBytes: 100, summaryBytes: 400, k: 3 }, { shardBytes: 100, summaryBytes: 1e9 }, { shardBytes: 1, summaryBytes: 2, k: 1 }]) {
    const file = build(rows(list), opts);
    for (const ranges of [true, false]) {
      const index = await open("x", server(file, { ranges }));
      // Keys with no letters or digits aren't kept.
      const all = list.map(([key, score, data = key]) => ({ key: normalize(key), score, data })).filter((r) => r.key);
      for (const q of ["", "a", "ab", "abc", "ca", "éé", "b a", "cab", "aaaaaaaaaaa", "zz", "😀", "😀b", "acbacb"]) {
        const nq = normalize(q);
        const { records, complete } = await index.lookup(q);
        const want = all.filter((r) => r.key.startsWith(nq) || nq.startsWith(r.key)).sort(order);
        const got = records.map((r) => ({ key: r.key, score: r.score, data: r.text }));
        if (complete) {
          assert.deepEqual(got, want.map((r) => ({ key: r.key, score: r.score, data: r.data })), `${JSON.stringify(opts)} "${q}"`);
        } else {
          // The best k rows under the query, and every row the query runs past.
          const under = want.filter((r) => r.key.startsWith(nq) && r.key !== nq).slice(0, index.info.k);
          const past = want.filter((r) => !r.key.startsWith(nq) || r.key === nq);
          assert.deepEqual(got, [...under, ...past].sort(order).map((r) => ({ key: r.key, score: r.score, data: r.data })), `${JSON.stringify(opts)} "${q}" (summary)`);
        }
      }
    }
  }
});

test("keys worked out from the data aren't stored", async () => {
  const keyOf = (data) => data.split("\t")[0];
  const list = rows([["Paris", 9, "Paris\tFrance"], ["Paree", 3, "Paris\tFrance (slang)"]]);
  const plain = build(list);
  const lean = build(list, { keyOf });
  assert.ok(lean.length < plain.length);
  await assert.rejects(open("x", server(lean)), /built with keyOf/);
  const index = await open("x", { ...server(lean), keyOf });
  assert.deepEqual((await index.lookup("par")).records.map((r) => [r.key, r.text]), [["paris", "Paris\tFrance"], ["paree", "Paris\tFrance (slang)"]]);
  assert.throws(() => build(rows([["a", 1, "two\nlines"]])), /line break/);
});

test("scores worked out from the data aren't stored", async () => {
  const scoreOf = (data) => Number(data.split("\t")[1]);
  // The last row's score disagrees with scoreOf, so it is kept.
  const list = rows([["Paris", 9, "Paris\t9"], ["Paree", 3, "Paree\t3"], ["Parma", 5, "Parma\t1"]]);
  const lean = build(list, { scoreOf });
  const many = rows(Array.from({ length: 2000 }, (_, i) => [`p${i}`, (i * 7919) % 1000, `p${i}\t${(i * 7919) % 1000}`]));
  assert.ok(build(many, { scoreOf }).length < build(many).length);
  await assert.rejects(open("x", server(lean)), /built with scoreOf/);
  const index = await open("x", { ...server(lean), scoreOf });
  assert.deepEqual((await index.lookup("par")).records.map((r) => [r.key, r.score]), [["paris", 9], ["parma", 5], ["paree", 3]]);
});

test("a key with no letters or digits is left out: it would match every query", async () => {
  const index = await open("x", server(build(rows([["-", 5], ["Paris", 9]]))));
  assert.equal(index.info.dropped, 1);
  assert.deepEqual((await index.lookup("paris")).records.map((r) => r.text), ["Paris"]);
});

test("refuses a file that isn't one", async () => {
  await assert.rejects(open("x", server(new Uint8Array(100))), /not an index file/);
});

test("rows are stored by column, and come back as they went in", () => {
  const lines = ["\t9\tParis\tFrance", "paree\t3\tParis", "\t0\t", "x\t1\ta\t\tb\t", "\t12\tOne\tTwo\tThree\tFour"];
  const text = toColumns(lines);
  assert.equal(text.split("\n").slice(0, 6).join(" "), "5 4 3 3 6 6");
  assert.deepEqual(fromColumns(text), lines);
  assert.deepEqual(fromColumns(toColumns([])), []);
  assert.throws(() => fromColumns("2\n3\n3\na"), /corrupt/);
});

test("refuses a file of another format", async () => {
  const file = build(rows([["Paris", 9]]));
  new DataView(file.buffer).setUint32(4, 1, true);
  await assert.rejects(open("x", server(file)), /is format 1; this reader reads 3/);
});

test("by default, opening is one request, and a lookup at most one more", async () => {
  // Small blobs, for summaries and split prefixes from a few rows; the
  // first read as by default.
  const rand = random(11);
  const list = [];
  for (let i = 0; i < 60000; i++) {
    let key = "";
    for (let n = 2 + Math.floor(rand() * 8); n > 0; n--) key += "abcdefgh"[Math.floor(rand() * 8)];
    list.push([key, Math.floor(rand() * 100000), `${key}\tsomewhere ${Math.floor(rand() * 500)}\t${(rand() * 180).toFixed(3)},${(rand() * 90).toFixed(3)}`]);
  }
  const file = build(rows(list), { shardBytes: 4096, summaryBytes: 16384 });
  const { fetch, log } = server(file);
  const index = await open("x", { fetch });
  assert.equal(log.length, 1);
  assert.ok(index.summary.size > 0 && index.info.copies > 0, `${index.summary.size} summaries, ${index.info.copies} copies`);
  // One at a summary, and one that runs past split prefixes: a request at
  // most (none where the first read already holds the blob).
  for (const q of ["a", "abcdefghab", "hgfedcbahg"]) {
    const before = log.length;
    await index.lookup(q);
    assert.ok(log.length - before <= 1, `${q}: ${log.length - before} requests`);
  }
});

test("shards are cut before rows whose keys start the next shard's, where they can be", async () => {
  // "park" twelve times, then a few "park …" rows, among many others:
  // wherever a shard would end in or just after them, it ends before them.
  const pad = (i) => String(i).padStart(4, "0");
  const list = [];
  for (let i = 0; i < 3000; i++) list.push([`pa ${pad(i)}`, i % 97]);
  for (let i = 0; i < 12; i++) list.push(["park", 50, `park ${i}`]);
  for (let i = 0; i < 5; i++) list.push([`park ${pad(i)}`, i]);
  for (let i = 0; i < 3000; i++) list.push([`pb ${pad(i)}`, i % 89]);
  for (let shardBytes of [600, 700, 800, 900, 1000, 1100, 1200]) {
    const index = await open("x", server(build(rows(list), { shardBytes, summaryBytes: 1e9 })));
    assert.equal(index.info.copies, 0, `shardBytes ${shardBytes}`);
    const found = (await index.lookup("park 0003")).records.map((r) => r.text);
    assert.equal(found.length, 13);
  }
});

test("a lookup finds the rows it runs past from its blob alone, and a dump has each row once", async () => {
  // "ag" and "agn" end one shard, "agnes …" fill the next: "agnesx" reads
  // only the second, whose copies hold them. "a" is summarized: its summary
  // holds "a" itself as a copy.
  const pad = (i) => String(i).padStart(4, "0");
  const list = [["a", 7], ["ag", 5], ["agn", 3]];
  for (let i = 0; i < 2000; i++) list.push([`agnes ${pad(i)}`, i % 50]);
  for (let i = 0; i < 2000; i++) list.push([`b ${pad(i)}`, i % 50]);
  const file = build(rows(list), { shardBytes: 1024, summaryBytes: 4096, k: 5 });
  const { fetch, log } = server(file);
  const index = await open("x", { fetch });
  const [a, b] = shardRange(index.firsts, "agnesx");
  assert.ok(a === b && a > 0, `shards ${a}..${b}`);
  const before = log.length;
  const found = (await index.lookup("agnesx")).records.map((r) => r.key);
  assert.deepEqual(found, ["a", "ag", "agn"]);
  assert.ok(log.length - before <= 1);
  assert.ok(index.summary.has("a"));
  const atA = await index.lookup("a");
  assert.equal(atA.complete, false);
  assert.ok(atA.records.some((r) => r.key === "a"));
  const all = await index.rows(index.shards);
  assert.equal(all.length, list.length);
});
