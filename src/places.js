// The place index's line format, shared by the builder (tools/place-index.mjs)
// and the app's search (chat-maps/website js/core/places.js), which must agree
// on it: how names are normalised and keyed, and what each column means.
//
// Each place is a line, keyed by its name, tab-separated:
//   osm  name  kind  context  w,s,e,n  qrankBucket  populationBucket  wikidata  display
// osm is "r123" for a place with an OSM boundary relation, "w789" for a park,
// ski area or campus drawn as one way, or "n456" for a city or town that OSM
// only has as a point; its box is then approximate. (The OSM type's first
// letter and the id: the boundary file's ids too.) wikidata is its Wikidata
// item ("Q64"), where it has one. display is the name to show when it isn't
// the line's: on a line under a place's local name, its English name
// ("München" shows as "Munich (München)"). Empty columns at the end are left
// off, and columns may be added at the end: a reader ignores those it
// doesn't know. Parks, protected areas,
// ski areas and universities, and parts of places (a city's districts and
// neighbourhoods), have the town they're in first in their context.

/**
 * The pointer to the current place index ({ url, tsv, source, timestamp }),
 * which the Place index workflow writes. url (the index) and tsv (every
 * place as a table) are relative to the pointer: resolve them with
 * new URL(url, PLACES). (Absolute in pointers before December 2026; new URL
 * takes either.)
 */
export const PLACES = "https://files.furfle.com/site/places/latest.json";

// Index into this list is the "kind" column.
export const KINDS = ["", "country", "dependency", "region", "county", "localadmin", "locality", "megacity", "city", "town", "village", "hamlet",
  "ski_area", "university", "park", "protected_area",
  // Parts of places (tools/place-parts.mjs).
  "district", "neighbourhood", "suburb", "quarter", "borough", "ward"];

/** Lowercase, strip accents, and reduce to space-separated words (any script). */
export function normalize(s) {
  return String(s)
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** A line's key in the index, its name: the index doesn't store it twice. */
export const placeKey = (line) => line.split("\t", 2)[1];

/** A line as { osm, name, kind, context, bbox: [w, s, e, n], q, p, wikidata, display } ("" where none). */
export function parsePlace(line) {
  const [id, name, kind, context, bbox, q, p, wikidata = "", display = ""] = line.split("\t");
  return { osm: id, name, kind: KINDS[Number(kind)] || "", context, bbox: bbox.split(",").map(Number), q: Number(q), p: Number(p), wikidata, display };
}
