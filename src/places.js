// The place index's line format, shared by the builder (tools/place-index.mjs)
// and the app's search (chat-maps/website js/core/places.js), which must agree
// on it: how names are normalised and keyed, and what each column means.
//
// Each place is a line, keyed by its name, tab-separated:
//   osm  name  kind  context  w,s,width,height  qrankBucket  populationBucket  wikidata  display
// osm is "r123" for a place with an OSM boundary relation, "w789" for a park,
// ski area or campus drawn as one way, or "n456" for a city or town that OSM
// only has as a point; its box is then approximate. (The OSM type's first
// letter and the id: the boundary file's ids too.) Its box is its west and
// south edges and its width and height, in degrees to 3 decimals (smaller
// than the east and north edges). wikidata is its Wikidata
// item ("Q64"), where it has one. display is the name to show when it isn't
// the line's: on a line under a place's local name, its English name
// ("München" shows as "Munich (München)"). Empty columns at the end are left
// off, and columns may be added at the end: a reader ignores those it
// doesn't know. Parks, protected areas,
// ski areas and universities, and parts of places (a city's districts and
// neighbourhoods), have the town they're in first in their context.

import { open } from "./prefixshards/index.js";
import { fold } from "./prefixshards/normalize.js";

/**
 * The line format's id, stored in the index file's meta. Bump it with any
 * change to the columns, placeKey or placeScore: openPlaces then refuses
 * files built with another, rather than misreading them.
 */
export const PLACE_FORMAT = "places-1";

/**
 * The id file's format: a prefixshards file of lines "<id>\t<place line>",
 * keyed by the id, a line for each place under its OSM id ("r123") and
 * another under its Wikidata item ("Q64"), if it has one.
 */
export const IDS_FORMAT = "place-ids-1";

/** An id-file line's key, its id. */
export const idKey = (line) => line.split("\t", 1)[0];

/** The pointer to the current place index ({ url, ids, source, timestamp }: ids, the id file's), which the Place index workflow writes. */
export const PLACES = "https://files.furfle.com/site/places/latest.json";

// Index into this list is the "kind" column.
export const KINDS = ["", "country", "dependency", "region", "county", "localadmin", "locality", "megacity", "city", "town", "village", "hamlet",
  "ski_area", "university", "park", "protected_area",
  // Parts of places (tools/place-parts.mjs).
  "district", "neighbourhood", "suburb", "quarter", "borough", "ward"];

/** Lowercase, strip accents, and reduce to space-separated words (any script). */
export function normalize(s) {
  return fold(s)
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** A line's key in the index, its name: the index doesn't store it twice. */
export const placeKey = (line) => line.split("\t", 2)[1];

/**
 * A line's score in the index, for ranking: how well known it is, 5 points
 * per QRank bucket and 1 per population bucket, in hundreds; then, to break
 * ties, how big its box is (0-99). The index doesn't store it either.
 */
export function placeScore(line) {
  const c = line.split("\t", 7);
  const [, , width, height] = c[4].split(",").map(Number);
  const size = Math.min(99, Math.max(0, Math.round(10 * Math.log10(width * height)) + 60));
  return (Number(c[5]) * 5 + Number(c[6])) * 100 + size;
}

/**
 * Open a place index file (the url the pointer names) for lookups: a
 * prefixshards index whose rows are place lines. One request.
 * @param {string} url
 * @param {{fetch?: typeof fetch, initialBytes?: number}} [opts]
 */
export async function openPlaces(url, { fetch = globalThis.fetch, initialBytes } = {}) {
  const index = await open(url, { fetch, initialBytes, keyOf: placeKey, scoreOf: placeScore });
  const format = index.meta?.format;
  if (format !== PLACE_FORMAT) throw new Error(`place index: ${url} is ${format ? `format ${format}` : "of no known format"}; this reader reads ${PLACE_FORMAT}`);
  return index;
}

/**
 * Open a place id file (the pointer's ids) for lookups. One request.
 * @param {string} url
 * @param {{fetch?: typeof fetch}} [opts]
 */
export async function openPlaceIds(url, { fetch = globalThis.fetch } = {}) {
  const index = await open(url, { fetch, keyOf: idKey, scoreOf: () => 0 });
  const format = index.meta?.format;
  if (format !== IDS_FORMAT) throw new Error(`place ids: ${url} is ${format ? `format ${format}` : "of no known format"}; this reader reads ${IDS_FORMAT}`);
  return index;
}

const round3 = (x) => Math.round(x * 1e3) / 1e3;

/** A line as { osm, name, kind, context, bbox: [w, s, e, n], q, p, wikidata, display } ("" where none). */
export function parsePlace(line) {
  const [id, name, kind, context, box, q, p, wikidata = "", display = ""] = line.split("\t");
  const [w, s, width, height] = box.split(",").map(Number);
  return { osm: id, name, kind: KINDS[Number(kind)] || "", context, bbox: [w, s, round3(w + width), round3(s + height)], q: Number(q), p: Number(p), wikidata, display };
}
