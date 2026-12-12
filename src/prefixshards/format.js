// The file, in order:
//
//   header (20 bytes)  "PSHD", format version, meta length, contents length,
//                      exact rows' length (each a little-endian u32)
//   meta               JSON: normalization, counts, k, summaryBytes, the
//                      caller's meta
//   contents           raw DEFLATE of the table of contents (below)
//   exact rows         a blob (below): the rows a query runs past that its
//                      own read wouldn't hold, by shard
//   summaries          blobs
//   shards             blobs
//
// The shards are the rows in key order, cut into runs of about shardBytes
// compressed. A query reads the shards its prefix may be in (shardRange,
// below): one request, as they sit side by side. Where those take more
// than summaryBytes, it reads its prefix's summary instead: the best k rows
// whose key starts with the prefix and is longer.
//
// Exact rows: those whose key starts the next shard's first key (a query
// that runs past the key reads from a later shard; the build cuts shards
// where there are fewest of these), and those whose key is a summarized
// prefix.
//
// Table of contents, in unsigned LEB128 numbers and length-prefixed UTF-8,
// a column at a time:
//
//   the number of summary blobs, then each one's length
//   the number of shards, then their first keys (key column, below), each
//   one's length, and how many of the exact rows are from it
//   the number of summarized prefixes, then the prefixes (key column), each
//   one's summary blob (an index into the summary blobs; a chain of
//   prefixes with the same best rows shares one), and how many longer keys
//   it summarizes
//
// A key column is each key's length shared with the key before it (in
// UTF-16 units), then the rest of each. Offsets are not stored: each blob
// starts where the one before it ends.
//
// Each row is
//
//   key \t score \t data
//
// with the key left empty where the build's keyOf(data) gives it, and the
// score where its scoreOf(data) does. Keys are letters and digits, never
// empty.
//
// A blob stores its rows by column, which compresses better than a line per
// row (each column's values are alike; format 1 had a line per row): a
// row's fields are its tab-separated parts (key, score, then data's own
// columns), and the blob is lines of text:
//
//   the number of rows
//   each row's number of fields, a line each
//   field 1 of every row, a line each; then field 2 of every row; …: for
//   field i, only the rows with at least i fields, in row order.
//
// (A row with fewer fields leaves no line in the columns it hasn't.)
export const MAGIC = [0x50, 0x53, 0x48, 0x44]; // "PSHD"
/** The format the builder writes and the reader reads. */
export const VERSION = 2;
export const HEADER_BYTES = 20;

export class Writer {
  constructor() { this.buf = new Uint8Array(1024); this.n = 0; }
  room(k) {
    if (this.n + k <= this.buf.length) return;
    const b = new Uint8Array(Math.max(this.buf.length * 2, this.n + k));
    b.set(this.buf.subarray(0, this.n));
    this.buf = b;
  }
  uint(v) { // unsigned LEB128
    this.room(8);
    while (v >= 0x80) { this.buf[this.n++] = (v % 0x80) | 0x80; v = Math.floor(v / 0x80); }
    this.buf[this.n++] = v;
  }
  bytes(b) { this.uint(b.length); this.room(b.length); this.buf.set(b, this.n); this.n += b.length; }
  done() { return this.buf.subarray(0, this.n); }
}

export class Reader {
  constructor(buf) { this.buf = buf; this.at = 0; }
  uint() {
    let v = 0;
    for (let scale = 1; ; scale *= 0x80) {
      const b = this.buf[this.at++];
      if (b === undefined) throw new Error("prefixshards: corrupt file");
      v += (b & 0x7f) * scale;
      if (b < 0x80) return v;
    }
  }
  bytes() {
    const n = this.uint();
    if (this.at + n > this.buf.length) throw new Error("prefixshards: corrupt file");
    return this.buf.subarray(this.at, (this.at += n));
  }
}

/** A blob's rows (lines "key\tscore\tdata") as its text: by column. */
export function toColumns(lines) {
  const rows = lines.map((l) => l.split("\t"));
  const out = [String(rows.length), ...rows.map((r) => String(r.length))];
  const widest = Math.max(0, ...rows.map((r) => r.length));
  for (let i = 0; i < widest; i++) for (const r of rows) if (i < r.length) out.push(r[i]);
  return out.join("\n");
}

/** A blob's text back to its rows' lines. */
export function fromColumns(text) {
  const parts = text.split("\n");
  const n = Number(parts[0]);
  const widths = parts.slice(1, n + 1).map(Number);
  const rows = widths.map(() => []);
  let at = n + 1;
  const widest = Math.max(0, ...widths);
  for (let i = 0; i < widest; i++) for (let r = 0; r < n; r++) if (i < widths[r]) rows[r].push(parts[at++]);
  if (!(n >= 0) || at !== parts.length) throw new Error("prefixshards: corrupt file");
  return rows.map((r) => r.join("\t"));
}

/** How many UTF-16 units a and b share at the start, never splitting a pair. */
export function shared(a, b) {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  const c = a.charCodeAt(n - 1);
  if (n > 0 && c >= 0xd800 && c <= 0xdbff) n--;
  return n;
}

/**
 * The shards a query for prefix reads, as [first, last] indexes into
 * firsts (the shards' first keys, sorted): from the shard where prefix would
 * sit, through the last one whose first key starts with it.
 */
export function shardRange(firsts, prefix) {
  // The last shard whose first key is at most prefix (or the first shard).
  let lo = 0;
  let hi = firsts.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (firsts[mid] <= prefix) lo = mid + 1;
    else hi = mid;
  }
  const a = Math.max(0, lo - 1);
  let b = a;
  while (b + 1 < firsts.length && firsts[b + 1].startsWith(prefix)) b++;
  return [a, b];
}
