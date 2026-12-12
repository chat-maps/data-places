import { normalize, NORMALIZATION } from "./normalize.js";
import { MAGIC, VERSION, HEADER_BYTES, Reader, fromColumns, shardRange } from "./format.js";

export { normalize, NORMALIZATION };

const utf8 = new TextDecoder();
const bytes = new TextEncoder();

/** One row of the index. */
class Record {
  constructor(key, score, text) { this.key = key; this.score = score; this.text = text; }
  /** the data as UTF-8 bytes */
  get data() { return bytes.encode(this.text); }
}

/**
 * Open an index file over HTTP. Only `Range: bytes=a-b` requests are sent, so
 * a cross-origin server needs no preflight. A server that ignores Range and
 * sends the whole file works too: it is downloaded once.
 *
 * @param {string} url  Give each build its own URL: shards read from two
 *   builds would not fit together.
 * @param {object} [opts]
 * @param {typeof fetch} [opts.fetch]
 * @param {number} [opts.initialBytes=98304]  The first request; it usually
 *   holds the whole table of contents and the exact rows (more is read if
 *   not).
 * @param {(data: string) => string} [opts.keyOf]  The build's keyOf, if it
 *   had one.
 * @param {(data: string) => number} [opts.scoreOf]  The build's scoreOf, if
 *   it had one.
 */
export async function open(url, { fetch = globalThis.fetch, initialBytes = 98304, keyOf, scoreOf } = {}) {
  const index = new Index(url, fetch);
  const head = await index.read(0, Math.max(initialBytes, HEADER_BYTES), true);
  if (head.length < HEADER_BYTES || MAGIC.some((b, i) => head[i] !== b)) throw new Error(`prefixshards: ${url} is not an index file`);
  const view = new DataView(head.buffer, head.byteOffset, HEADER_BYTES);
  const version = view.getUint32(4, true);
  if (version !== VERSION) throw new Error(`prefixshards: ${url} is format ${version}; this reader reads ${VERSION}`);
  const metaLength = view.getUint32(8, true);
  const info = JSON.parse(utf8.decode(await index.read(HEADER_BYTES, metaLength)));
  if (info.normalization !== NORMALIZATION) throw new Error(`prefixshards: ${url} uses normalization ${info.normalization}; this reader uses ${NORMALIZATION}`);
  if (info.keyOf && !keyOf) throw new Error(`prefixshards: ${url} was built with keyOf; pass the same function to open`);
  if (info.scoreOf && !scoreOf) throw new Error(`prefixshards: ${url} was built with scoreOf; pass the same function to open`);
  index.keyOf = keyOf;
  index.scoreOf = scoreOf;
  index.info = info;
  index.meta = info.meta;
  const contentsAt = HEADER_BYTES + metaLength;
  const contentsLength = view.getUint32(12, true);
  const exactAt = contentsAt + contentsLength;
  const exactLength = view.getUint32(16, true);
  index.contents(await inflate(await index.read(contentsAt, contentsLength)), exactAt + exactLength);
  // The exact rows, each with the shard it's from.
  const exact = exactLength ? index.parse(await inflate(await index.read(exactAt, exactLength))) : [];
  let at = 0;
  index.shards.forEach((shard, n) => {
    for (let c = 0; c < shard.exact; c++) index.exactRows.push({ ...exact[at++], shard: n });
  });
  return index;
}

class Index {
  constructor(url, fetch) {
    this.url = url;
    // Never called as this.fetch(...): a browser's fetch refuses another `this`.
    this.get = (...args) => fetch(...args);
    this.chunks = []; // {start, bytes} already downloaded
    this.whole = null; // the file, if the server ignored Range
    this.blobs = new Map(); // offset -> Promise of its rows
    this.exactRows = []; // {key, score, text, shard}
  }

  contents(raw, at) {
    const r = new Reader(raw);
    const blobs = [];
    for (let n = r.uint(); n > 0; n--) {
      const length = r.uint();
      blobs.push({ offset: at, length });
      at += length;
    }
    const keys = (n) => {
      const sharedLengths = Array.from({ length: n }, () => r.uint());
      let last = "";
      return sharedLengths.map((m) => (last = last.slice(0, m) + utf8.decode(r.bytes())));
    };
    const n = r.uint();
    this.firsts = keys(n); // each shard's first key, in key order
    this.shards = this.firsts.map((first) => ({ first, offset: 0, length: r.uint(), exact: 0 }));
    for (const s of this.shards) s.exact = r.uint();
    for (const s of this.shards) {
      s.offset = at;
      at += s.length;
    }
    const m = r.uint();
    const prefixes = keys(m);
    const which = prefixes.map(() => r.uint());
    this.summary = new Map(prefixes.map((p, i) => [p, { ...blobs[which[i]], rows: r.uint() }])); // prefix -> {offset, length, rows: how many longer keys it summarizes}
  }

  /**
   * Find rows by the start of their key.
   * @param {string} text  normalized here
   * @returns {Promise<{query: string, complete: boolean, records: Record[]}>}
   *   records, best first: those whose key starts with the query, and those
   *   whose key the query starts with ("jasper alberta" finds "Jasper").
   *   When complete is false, only the best of the first kind are there.
   */
  async lookup(text) {
    const query = normalize(text);
    const [a, b] = shardRange(this.firsts, query);
    const summary = this.summary.get(query);
    let rows;
    let complete = true;
    if (summary) {
      // Its best longer keys; those equal to it, and the keys it runs past, came with the contents.
      rows = [...(await this.rows([summary])), ...this.exactRows.filter((r) => query.startsWith(r.key))];
      complete = summary.rows <= this.info.k;
    } else {
      // Its shards; and the keys it runs past from shards before them, which came with the contents.
      rows = [...(await this.rows(this.shards.slice(a, b + 1))), ...this.exactRows.filter((r) => r.shard < a && query.startsWith(r.key))];
    }
    const found = [];
    for (const r of rows) if (r.key.startsWith(query) || query.startsWith(r.key)) found.push(new Record(r.key, r.score, r.text));
    // Best first; then by key, then by data, so the order never depends on where a row was read from.
    found.sort((x, y) => y.score - x.score || (x.key < y.key ? -1 : x.key > y.key ? 1 : x.text < y.text ? -1 : x.text > y.text ? 1 : 0));
    return { query, complete, records: found };
  }

  // A blob's rows, with their keys and scores.
  parse(raw) {
    const rows = [];
    for (const line of fromColumns(utf8.decode(raw))) {
      const a = line.indexOf("\t");
      const b = line.indexOf("\t", a + 1);
      const text = line.slice(b + 1);
      const score = line.slice(a + 1, b);
      rows.push({ key: line.slice(0, a) || normalize(this.keyOf(text)), score: score === "" ? this.scoreOf(text) : Number(score), text });
    }
    return rows;
  }

  // The rows of blobs that sit back to back in the file, read together.
  async rows(blobs) {
    const missing = blobs.filter((b) => !this.blobs.has(b.offset));
    if (missing.length) {
      const start = missing[0].offset;
      const last = missing[missing.length - 1];
      const got = this.read(start, last.offset + last.length - start);
      for (const b of missing) {
        const p = got.then((all) => inflate(all.subarray(b.offset - start, b.offset - start + b.length))).then((raw) => this.parse(raw));
        p.catch(() => this.blobs.delete(b.offset));
        this.blobs.set(b.offset, p);
      }
    }
    return (await Promise.all(blobs.map((b) => this.blobs.get(b.offset)))).flat();
  }

  async read(offset, length, short = false) {
    const end = offset + length;
    const have = () => {
      if (this.whole) return this.whole.subarray(offset, end);
      for (const c of this.chunks) if (c.start <= offset && end <= c.start + c.bytes.length) return c.bytes.subarray(offset - c.start, end - c.start);
    };
    let bytes = have();
    if (bytes) return bytes;
    const res = await this.get(this.url, { headers: { Range: `bytes=${offset}-${end - 1}` } });
    if (!res.ok) throw new Error(`prefixshards: HTTP ${res.status} for ${this.url}`);
    const body = new Uint8Array(await res.arrayBuffer());
    if (res.status === 206) {
      const start = Number(/^bytes (\d+)-/.exec(res.headers.get("content-range") ?? "")?.[1] ?? offset);
      this.chunks.push({ start, bytes: body });
    } else {
      this.whole = body;
    }
    bytes = have();
    // The first read may ask for more than the file holds.
    if (!bytes && short) return body;
    if (!bytes) throw new Error(`prefixshards: short read at ${offset} from ${this.url}`);
    return bytes;
  }
}

async function inflate(bytes) {
  const stream = new Response(bytes.slice()).body.pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
