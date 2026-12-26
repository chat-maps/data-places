// The place index's lines sorted by where they are (chat-maps/data-places#72):
// the cell file, published beside the index and named by the pointer's
// `cells`. A region's places can be read from it on their own, to build a
// region's own place index (src/region.js).
//
// The file, in order:
//
//   header (16 bytes)  "PCEL", format version, meta length, directory length
//                      (each a little-endian u32)
//   meta               JSON: { format: CELL_FORMAT, maxZoom, index } (index:
//                      the place index's meta)
//   directory          raw DEFLATE of the cells, in unsigned LEB128 numbers:
//                      for each zoom from 0 to maxZoom, how many cells, then
//                      each one's number (row * 2^zoom + column) less the
//                      one before's (the first's less 0), then each one's
//                      length. Offsets are not stored: each cell starts where
//                      the one before it ends, from the end of the directory.
//   cells              blobs: raw DEFLATE of the cell's lines, by column
//                      (prefixshards' toColumns), in UTF-8 byte order
//
// Cells are squares of 360 / 2^zoom degrees, from -180 west and -90 south.
// A line goes in the cell holding its box's centre, at the most zoomed in
// zoom (to maxZoom) whose cells are at least as wide and tall as its box. So
// its box is inside that cell and the ones around it, and a region's lines
// are in the cells meeting the region, and the ones around them, at each zoom
// (cellsFor).

import { Reader, fromColumns } from "./prefixshards/format.js";

/** The cell file's format id, in its meta. */
export const CELL_FORMAT = "place-cells-1";
export const CELL_MAGIC = [0x50, 0x43, 0x45, 0x4c]; // "PCEL"
export const CELL_VERSION = 1;
export const CELL_HEADER_BYTES = 16;

const utf8 = new TextDecoder();
const size = (z) => 360 / 2 ** z;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
// Columns and rows at a zoom (one row at zoom 0).
const columns = (z) => 2 ** z;
const rows = (z) => Math.max(1, 2 ** z / 2);

/**
 * A line's box, [w, s, e, n].
 * @param {string} line
 * @returns {number[]}
 */
export function lineBox(line) {
  const [w, s, width, height] = line.split("\t", 5)[4].split(",").map(Number);
  return [w, s, w + width, s + height];
}

/**
 * The cell a line goes in: { zoom, number } (number: row * 2^zoom + column).
 * @param {string} line
 * @param {number} maxZoom
 * @returns {{zoom: number, number: number}}
 */
export function cellOf(line, maxZoom) {
  const [w, s, e, n] = lineBox(line);
  let z = maxZoom;
  while (z > 0 && size(z) < Math.max(e - w, n - s)) z--;
  const x = clamp(Math.floor(((w + e) / 2 + 180) / size(z)), 0, columns(z) - 1);
  const y = clamp(Math.floor(((s + n) / 2 + 90) / size(z)), 0, rows(z) - 1);
  return { zoom: z, number: y * columns(z) + x };
}

/**
 * The cells, at a zoom, that may hold lines whose box meets bbox: those
 * meeting it, and the ones around them.
 * @param {number[]} bbox  [w, s, e, n]
 * @param {number} z
 * @returns {(number: number) => boolean}
 */
export function cellsFor([w, s, e, n], z) {
  const x0 = Math.floor((w + 180) / size(z)) - 1, x1 = Math.floor((e + 180) / size(z)) + 1;
  const y0 = Math.floor((s + 90) / size(z)) - 1, y1 = Math.floor((n + 90) / size(z)) + 1;
  return (number) => {
    const x = number % columns(z), y = Math.floor(number / columns(z));
    return x >= x0 && x <= x1 && y >= y0 && y <= y1;
  };
}

/**
 * Whether a line's box meets bbox (touching counts).
 * @param {string} line
 * @param {number[]} bbox  [w, s, e, n]
 */
export function meets(line, [w, s, e, n]) {
  const [a, b, c, d] = lineBox(line);
  return a <= e && c >= w && b <= n && d >= s;
}

/**
 * A region's boxes: its own, or the one it is.
 * @param {number[] | number[][]} region  [w, s, e, n], or several
 * @returns {number[][]}
 */
export const boxesOf = (region) => (typeof region[0] === "number" ? [region] : region);

/**
 * The lines of a cell file whose box meets bbox, read by range: the header
 * and directory, then the cells that may hold them, as few requests as the
 * cells' places allow (cells at most `gap` bytes apart are read together).
 * @param {string} url  the cell file (the pointer's `cells`)
 * @param {number[] | number[][]} bbox  [w, s, e, n], or several: the lines that
 *   meet any of them, each once
 * @param {{fetch?: typeof fetch, gap?: number}} [opts]
 * @returns {Promise<{meta: object, lines: string[], bytes: number}>}  meta: the
 *   file's; bytes: how many were read
 */
export async function linesIn(url, bbox, { fetch = globalThis.fetch, gap = 65536 } = {}) {
  const boxes = boxesOf(bbox);
  let bytes = 0;
  const read = async (offset, length) => {
    const res = await fetch(url, { headers: { Range: `bytes=${offset}-${offset + length - 1}` } });
    if (res.status !== 206) throw new Error(`cell file: ${url}: no byte ranges (HTTP ${res.status})`);
    const got = new Uint8Array(await res.arrayBuffer());
    bytes += got.length;
    return got;
  };
  const head = await read(0, 65536);
  if (head.length < CELL_HEADER_BYTES || CELL_MAGIC.some((b, i) => head[i] !== b)) throw new Error(`cell file: ${url} is not a cell file`);
  const view = new DataView(head.buffer, head.byteOffset, CELL_HEADER_BYTES);
  const version = view.getUint32(4, true);
  if (version !== CELL_VERSION) throw new Error(`cell file: ${url} is version ${version}; this reader reads ${CELL_VERSION}`);
  const metaLength = view.getUint32(8, true), dirLength = view.getUint32(12, true);
  const start = CELL_HEADER_BYTES + metaLength + dirLength;
  const front = head.length >= start ? head : await read(0, start);
  const meta = JSON.parse(utf8.decode(front.subarray(CELL_HEADER_BYTES, CELL_HEADER_BYTES + metaLength)));
  if (meta.format !== CELL_FORMAT) throw new Error(`cell file: ${url} is ${meta.format ? `format ${meta.format}` : "of no known format"}; this reader reads ${CELL_FORMAT}`);
  const r = new Reader(await inflate(front.subarray(CELL_HEADER_BYTES + metaLength, start)));

  // The cells that may hold the region's lines, as [offset, length].
  const wanted = [];
  let at = start;
  for (let z = 0; z <= meta.maxZoom; z++) {
    const near = boxes.map((b) => cellsFor(b, z)), inside = (number) => near.some((f) => f(number));
    const numbers = [];
    for (let n = r.uint(), number = 0; n > 0; n--) numbers.push((number += r.uint()));
    for (const number of numbers) {
      const length = r.uint();
      if (inside(number)) wanted.push([at, length]);
      at += length;
    }
  }
  wanted.sort((a, b) => a[0] - b[0]);
  const runs = [];
  for (const [o, l] of wanted) {
    const last = runs.at(-1);
    if (last && o - (last.offset + last.length) <= gap) {
      last.length = o + l - last.offset;
      last.cells.push([o, l]);
    } else runs.push({ offset: o, length: l, cells: [[o, l]] });
  }
  const lines = [];
  await Promise.all(runs.map(async (run) => {
    const got = await read(run.offset, run.length);
    for (const [o, l] of run.cells) {
      for (const line of fromColumns(utf8.decode(await inflate(got.subarray(o - run.offset, o - run.offset + l))))) if (boxes.some((b) => meets(line, b))) lines.push(line);
    }
  }));
  return { meta, lines: lines.sort(), bytes };
}

async function inflate(bytes) {
  const stream = new Response(bytes.slice()).body.pipeThrough(new DecompressionStream("deflate-raw"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
