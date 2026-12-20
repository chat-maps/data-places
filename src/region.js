// A region's own place index, for a copy of the data that works offline (the
// website's region cuts, chat-maps/website#592): the places whose box meets
// the region, read from the published cell file (src/cells.js) by range, and
// built into a place index like the published one, so searchPlaces reads it
// as it does that. Node only (it builds with node:zlib).
//
//   import { regionIndex } from "@cldellow/places/region";
//   const { bytes, name, pointer } = await regionIndex([-80.62, 43.38, -80.38, 43.53]);
//   // write bytes to places/<name> and pointer to places/latest.json beside it

import { createHash } from "node:crypto";
import { build } from "./prefixshards/build.js";
import { linesIn } from "./cells.js";
import { PLACES, PLACE_FORMAT, placeKey, placeScore } from "./places.js";

/**
 * A place index of a region's places: every place whose box meets bbox. Its
 * meta is the published index's, with `region: bbox`, and lines and places
 * counting the region's (lines: all of them, short names too).
 * @param {number[]} bbox  [w, s, e, n]
 * @param {{index?: string, fetch?: typeof fetch}} [opts]  index: the pointer
 *   (latest.json) of the published index, which must name a cell file
 * @returns {Promise<{bytes: Uint8Array, name: string, pointer: object, lines: number, read: number}>}
 *   name: places-<hash>.bin; pointer: latest.json for it, its url relative
 *   (name), so it works wherever the two are put; lines: how many; read: the
 *   bytes read from the cell file
 */
export async function regionIndex(bbox, { index = PLACES, fetch = globalThis.fetch } = {}) {
  const res = await fetch(index, { cache: "no-cache" });
  if (!res.ok) throw new Error(`place index: HTTP ${res.status} for ${index}`);
  const { url, cells, ...info } = await res.json();
  if (!cells) throw new Error(`place index: ${index} names no cell file, so a region's places can't be read on their own`);
  const { meta, lines, bytes: read } = await linesIn(new URL(cells, index).href, bbox, { fetch });
  if (meta.index?.format !== PLACE_FORMAT) throw new Error(`place index: ${cells} holds lines of ${meta.index?.format ?? "no known format"}; this builder writes ${PLACE_FORMAT}`);
  const places = new Set(lines.map((l) => l.split("\t", 1)[0])).size;
  const bytes = build(lines, { meta: { ...meta.index, lines: lines.length, places, region: bbox }, keyOf: placeKey, scoreOf: placeScore });
  const name = `places-${createHash("sha256").update(bytes).digest("hex").slice(0, 12)}.bin`;
  return { bytes, name, pointer: { url: name, ...info, region: bbox }, lines: lines.length, read };
}
