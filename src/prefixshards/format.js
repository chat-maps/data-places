// The file, in order:
//
//   header (16 bytes)  "PSHD", format version, meta length, contents length
//                      (each a little-endian u32)
//   meta               JSON: counts, k, summaryBytes, the caller's meta
//   contents           raw DEFLATE of the table of contents (below)
//   summaries          blobs
//   shards             blobs
//
// A row is a line of text (its data). Its key and score are worked out
// from it, by the keyOf and scoreOf the caller gives both the builder and
// the reader. Keys are normalized (normalize.js): letters and digits, never
// empty; the normalization is part of the format, so changing it changes
// VERSION. Keys sort in UTF-8 byte order (compare, below).
//
// The shards are the rows in key order, cut into runs of about shardBytes
// compressed. A query reads the shards its prefix may be in (shardRange,
// below): one request, as they sit side by side. Where those take more
// than summaryBytes, it reads its prefix's summary instead: the best k rows
// whose key starts with the prefix and is longer.
//
// Every blob holds all a query routed to it needs, so a lookup is its blob
// or blobs, filtered. A query also finds the rows whose key it starts with
// ("jasperalberta" finds "jasper"), which sort before it, maybe in an
// earlier shard. So a shard starts with copies of the rows from earlier
// shards whose key starts its first key (the build cuts shards where there
// are fewest), and a summary with copies of the rows whose key its prefix
// starts with, itself included. A lookup over shards a..b uses shard a's
// copies; the others' are among those it reads.
//
// Table of contents, in unsigned LEB128 numbers and length-prefixed UTF-8,
// a column at a time:
//
//   the number of summary blobs, then each one's length
//   the number of shards, then their first keys (key column, below), then
//   each one's length
//   the number of summarized prefixes, then the prefixes (key column), each
//   one's summary blob (an index into the summary blobs; a chain of
//   prefixes with the same rows shares one), and how many longer keys it
//   summarizes
//
// A key column is, in UTF-8 bytes, each key's length shared with the key
// before it, then the rest of each. Offsets are not stored: each blob
// starts where the one before it ends.
//
// A blob is raw DEFLATE of lines of text: how many of its rows are copies
// (they come first), then its rows by column, which compresses better than
// a line per row (each column's values are alike). A row's fields are its
// tab-separated parts:
//
//   the number of copies
//   the number of rows, copies included
//   each row's number of fields, a line each
//   field 1 of every row, a line each; then field 2 of every row; …: for
//   field i, only the rows with at least i fields, in row order.
//
// (A row with fewer fields leaves no line in the columns it hasn't.)
export const MAGIC = [0x50, 0x53, 0x48, 0x44]; // "PSHD"
/** The format the builder writes and the reader reads. */
export const VERSION = 1;
export const HEADER_BYTES = 16;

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

/** A blob's rows (lines of data) as its text: by column. */
export function toColumns(lines) {
  const rows = lines.map((l) => l.split("\t"));
  const out = [String(rows.length), ...rows.map((r) => String(r.length))];
  const widest = Math.max(0, ...rows.map((r) => r.length));
  for (let i = 0; i < widest; i++) for (const r of rows) if (i < r.length) out.push(r[i]);
  return out.join("\n");
}

/** A blob's text: its copies, then its own rows. */
export function toBlobText(copies, rows) {
  return `${copies.length}\n${toColumns([...copies, ...rows])}`;
}

/** A blob's text back to { copies, rows }, each a list of lines. */
export function fromBlobText(text) {
  const nl = text.indexOf("\n");
  const c = Number(text.slice(0, nl));
  const lines = fromColumns(text.slice(nl + 1));
  if (!(c >= 0 && c <= lines.length)) throw new Error("prefixshards: corrupt file");
  return { copies: lines.slice(0, c), rows: lines.slice(c) };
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

/** How many bytes a and b (Uint8Arrays) share at the start. */
export function shared(a, b) {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}

/**
 * Compare strings in UTF-8 byte order (which is code point order), not
 * JavaScript's UTF-16 order: they differ where a character above U+FFFF meets
 * one from U+E000 to U+FFFF.
 */
export function compare(a, b) {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    let x = a.charCodeAt(i);
    let y = b.charCodeAt(i);
    if (x === y) continue;
    // Surrogates (above U+FFFF) sort after U+E000..U+FFFF.
    if (x >= 0xd800 && y >= 0xd800) {
      x = x >= 0xe000 ? x - 0x800 : x + 0x2000;
      y = y >= 0xe000 ? y - 0x800 : y + 0x2000;
    }
    return x - y;
  }
  return a.length - b.length;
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
    if (compare(firsts[mid], prefix) <= 0) lo = mid + 1;
    else hi = mid;
  }
  const a = Math.max(0, lo - 1);
  let b = a;
  while (b + 1 < firsts.length && firsts[b + 1].startsWith(prefix)) b++;
  return [a, b];
}
