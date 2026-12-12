import { deflateRawSync } from "node:zlib";
import { normalize, NORMALIZATION } from "./normalize.js";
import { MAGIC, VERSION, HEADER_BYTES, Writer, shared, toBlobText, shardRange } from "./format.js";

const utf8 = new TextEncoder();
const text = new TextDecoder("utf-8", { fatal: true });

/**
 * Build an index file.
 *
 * The defaults favour few requests over few bytes (hosts such as S3 and R2
 * bill by the request): a lookup reads up to 256 KB, and is complete a
 * letter or two sooner for it, so later keystrokes need no request.
 *
 * @param {Iterable<{key: string, score: number, data: string|Uint8Array}>} rows
 *   key: the text to find the row by (normalized here). score: a
 *   non-negative integer; higher ranks first. data: returned as is.
 * @param {object} [opts]
 * @param {object} [opts.meta]  JSON stored in the file, returned by the reader.
 * @param {number} [opts.shardBytes=65536]  The rows, in key order, are cut
 *   into shards of at most this, compressed (a row bigger than that gets a
 *   shard to itself).
 * @param {number} [opts.summaryBytes=262144]  A prefix whose shards take
 *   more than this gets a summary: its best rows, read in their place.
 * @param {number} [opts.k=1000]  Rows in a summary.
 * @param {(data: string) => string} [opts.keyOf]  Where a row's key can be
 *   worked out from its data, this does it (normalizing is done after), and
 *   rows it gets right store no key. The reader needs the same function.
 * @param {(data: string) => number} [opts.scoreOf]  Likewise for scores:
 *   rows whose score it gets right store none.
 * @returns {Uint8Array}
 */
export function build(rows, { meta = {}, shardBytes = 65536, summaryBytes = 262144, k = 1000, keyOf, scoreOf } = {}) {
  const recs = [];
  let dropped = 0;
  for (const row of rows) {
    if (!Number.isSafeInteger(row.score) || row.score < 0) throw new Error(`prefixshards: score must be a non-negative integer: ${row.score}`);
    const data = typeof row.data === "string" ? row.data : text.decode(row.data);
    if (data.includes("\n")) throw new Error(`prefixshards: data can't hold a line break: ${JSON.stringify(data.slice(0, 80))}`);
    const key = normalize(row.key);
    // A key with no letters or digits ("-") would match every query.
    if (!key) {
      dropped++;
      continue;
    }
    // A row is its key and score (each left out when keyOf or scoreOf gives
    // it) and its data.
    const keyKept = keyOf && normalize(keyOf(data)) === key ? "" : key;
    const scoreKept = scoreOf && scoreOf(data) === row.score ? "" : String(row.score);
    recs.push({ key, score: row.score, data, line: `${keyKept}\t${scoreKept}\t${data}`, i: recs.length });
  }
  recs.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : a.i - b.i));
  // Best first, in the order the reader gives (then by data).
  const byRank = (a, b) => b.score - a.score || (a.key < b.key ? -1 : a.key > b.key ? 1 : a.data < b.data ? -1 : a.data > b.data ? 1 : a.i - b.i);

  // Shards: runs of rows in key order, each nearly as big as fits, cut where
  // the fewest rows before the cut have keys that start the key after it
  // (each shard starts with copies of those: see format.js).
  const shards = []; // {lo, hi, first (key), blob}
  let copies = 0;
  for (let lo = 0; lo < recs.length; ) {
    let { hi } = fill(recs, lo, shardBytes);
    hi = bestCut(recs, lo, hi);
    const before = copiesOf(recs, recs[lo].key, 0, lo);
    copies += before.length;
    shards.push({ lo, hi, first: recs[lo].key, blob: encode(recs.slice(lo, hi), before) });
    lo = hi;
  }
  const firsts = shards.map((s) => s.first);
  const lengths = shards.map((s) => s.blob.length);

  // Summaries: every prefix whose shards (see shardRange) take more than
  // summaryBytes, found by walking down from "" while they do.
  const summaries = []; // deflated blobs
  const summaryEntries = []; // {prefix, blob, rows}
  const seen = new Map(); // a summary's rows -> its blob: a chain of prefixes with the same best rows shares one
  const pending = [""];
  while (pending.length) {
    const prefix = pending.pop();
    const [a, b] = shardRange(firsts, prefix);
    let bytes = 0;
    for (let s = a; s <= b; s++) bytes += lengths[s];
    // (One shard is read whole, whatever its size: a row too big for a shard.)
    if (bytes <= summaryBytes || a === b) continue;
    // The rows under it, longer than it; and as copies, those it runs past.
    const lo = lowerBound(recs, prefix);
    let mid = lo;
    while (mid < recs.length && recs[mid].key === prefix) mid++;
    let hi = mid;
    while (hi < recs.length && recs[hi].key.startsWith(prefix)) hi++;
    const best = recs.slice(mid, hi).sort(byRank).slice(0, k);
    const before = copiesOf(recs, prefix, 0, mid);
    const id = `${before.map((r) => r.i).join(",")}|${best.map((r) => r.i).join(",")}`;
    if (!seen.has(id)) {
      seen.set(id, summaries.length);
      copies += before.length;
      summaries.push(encode(best, before));
    }
    summaryEntries.push({ prefix, blob: seen.get(id), rows: hi - mid });
    // Its children: the next character of each key under it.
    for (let j = mid; j < hi; ) {
      const next = prefix + String.fromCodePoint(recs[j].key.codePointAt(prefix.length));
      pending.push(next);
      while (j < hi && recs[j].key.startsWith(next)) j++;
    }
  }
  summaryEntries.sort((a, b) => (a.prefix < b.prefix ? -1 : 1));

  // The contents, by column: summaries' blob lengths; the shards' first keys
  // (each as the length it shares with the one before, then the rest),
  // and lengths; the summarized prefixes (likewise), their
  // blobs and row counts.
  const toc = new Writer();
  toc.uint(summaries.length);
  for (const s of summaries) toc.uint(s.length);
  const keyColumns = (keys) => {
    let last = "";
    const n = keys.map((key) => {
      const m = shared(last, key);
      last = key;
      return m;
    });
    for (const m of n) toc.uint(m);
    keys.forEach((key, i) => toc.bytes(utf8.encode(key.slice(n[i]))));
  };
  toc.uint(shards.length);
  keyColumns(firsts);
  for (const n of lengths) toc.uint(n);
  toc.uint(summaryEntries.length);
  keyColumns(summaryEntries.map((e) => e.prefix));
  for (const e of summaryEntries) toc.uint(e.blob);
  for (const e of summaryEntries) toc.uint(e.rows);
  const contents = deflateRawSync(toc.done(), { level: 9 });
  const metaBytes = utf8.encode(JSON.stringify({
    normalization: NORMALIZATION, records: recs.length, dropped, shards: shards.length, summaries: summaries.length, copies,
    k, summaryBytes, keyOf: Boolean(keyOf), scoreOf: Boolean(scoreOf), meta,
  }));

  let size = HEADER_BYTES + metaBytes.length + contents.length;
  for (const s of summaries) size += s.length;
  for (const s of shards) size += s.blob.length;
  const out = new Uint8Array(size);
  out.set(MAGIC, 0);
  const view = new DataView(out.buffer);
  view.setUint32(4, VERSION, true);
  view.setUint32(8, metaBytes.length, true);
  view.setUint32(12, contents.length, true);
  let at = HEADER_BYTES;
  for (const part of [metaBytes, contents, ...summaries, ...shards.map((s) => s.blob)]) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

// The first row whose key is at least prefix.
function lowerBound(recs, prefix, lo = 0, hi = recs.length) {
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (recs[mid].key < prefix) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

// Where to end a shard of rows lo..hi-1: at hi, or a little before it (giving
// up at most a quarter of its rows), where fewer rows before the cut have keys
// that start the key after it. Rows with one key are kept together if they can be.
function bestCut(recs, lo, hi) {
  if (hi >= recs.length) return hi;
  let best = hi;
  let bestCost = Infinity;
  for (let c = hi; c > lo && c >= hi - Math.floor((hi - lo) / 4); c--) {
    const next = recs[c].key;
    const cost = copiesOf(recs, next, lo, c).length;
    if (cost < bestCost) {
      best = c;
      bestCost = cost;
      if (cost === 0) break;
    }
  }
  return best;
}

// The most rows from lo on that compress to max or less (at least one):
// { hi, blob }. Sized from the text's length, then corrected by compressing.
function fill(recs, lo, max) {
  const lineBytes = (a, b) => {
    let n = 0;
    for (let j = a; j < b; j++) n += recs[j].line.length + 1;
    return n;
  };
  const upTo = (bytes) => {
    let hi = lo;
    let n = 0;
    while (hi < recs.length && (hi === lo || n + recs[hi].line.length + 1 <= bytes)) n += recs[hi++].line.length + 1;
    return hi;
  };
  let ratio = 4; // text bytes per compressed byte, a first guess
  let best = { hi: lo + 1, blob: encode(recs.slice(lo, lo + 1)) };
  for (let tries = 0; tries < 8; tries++) {
    const hi = upTo(max * ratio * 0.97);
    const blob = encode(recs.slice(lo, hi));
    if (blob.length <= max && hi > best.hi) best = { hi, blob };
    if (hi === recs.length && blob.length <= max) break;
    const next = (lineBytes(lo, hi) / blob.length) * (blob.length <= max ? 1 : 0.95);
    if (blob.length <= max && blob.length > max * 0.95) break;
    ratio = next;
  }
  return best;
}

// A blob: copies, then rows, each in the order given (see format.js).
function encode(list, copies = []) {
  return deflateRawSync(utf8.encode(toBlobText(copies.map((r) => r.line), list.map((r) => r.line))), { level: 9 });
}

// The rows lo..hi-1 whose key starts key (or is it), in key order: a key's
// prefixes, by code point.
function copiesOf(recs, key, lo, hi) {
  const out = [];
  for (let end = 0; end < key.length; ) {
    end += key.codePointAt(end) > 0xffff ? 2 : 1;
    const p = key.slice(0, end);
    for (let j = lowerBound(recs, p, lo, hi); j < hi && recs[j].key === p; j++) out.push(recs[j]);
  }
  return out;
}
