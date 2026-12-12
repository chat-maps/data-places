// Place search as you type, over the published place index.
//
//   import { searchPlaces } from "data-places/search";
//   await searchPlaces("waterl", { near: [-80.5, 43.5] });
//   // [{ osm: "r2062154", name: "Waterloo", kind: "city", context: "Ontario, Canada", bbox, q, p, ... }, ...]

import { PLACES, normalize, parsePlace, openPlaces } from "./places.js";

// Without spaces: "St. Albert", "st albert" and "stalbert" are one name, as
// in the index.
const compact = (s) => s.replace(/ /g, "");

/** Abbreviations of regions and countries, as typed after a place's name ("victoria bc"). */
export const REGION_ABBR = Object.fromEntries(
  ("bc british columbia|ab alberta|sk saskatchewan|mb manitoba|on ontario|qc quebec|nb new brunswick|ns nova scotia|pe prince edward island|pei prince edward island|nl newfoundland|yt yukon|nt northwest territories|nu nunavut|" +
    "al alabama|ak alaska|az arizona|ar arkansas|ca california|co colorado|ct connecticut|de delaware|fl florida|ga georgia|hi hawaii|id idaho|il illinois|ia iowa|ks kansas|ky kentucky|la louisiana|me maine|md maryland|ma massachusetts|mi michigan|mn minnesota|ms mississippi|mo missouri|mt montana|ne nebraska|nv nevada|nh new hampshire|nj new jersey|nm new mexico|ny new york|nc north carolina|nd north dakota|oh ohio|ok oklahoma|or oregon|pa pennsylvania|ri rhode island|sc south carolina|sd south dakota|tn tennessee|tx texas|ut utah|vt vermont|va virginia|wa washington|wv west virginia|wi wisconsin|wy wyoming|dc district of columbia|" +
    "uk united kingdom|usa united states|us united states")
    .split("|").map((x) => [x.slice(0, x.indexOf(" ")), x.slice(x.indexOf(" ") + 1)]),
);

// The query must start the name. Words after the name may narrow by context:
// "waterloo ontario", "london uk".
function matches(place, query) {
  const name = normalize(place.name);
  if (compact(name).startsWith(compact(query))) return true;
  if (!query.startsWith(name + " ")) return false;
  const context = normalize(place.context).split(" ");
  // A region or country may be abbreviated: "victoria bc", "portland or".
  const has = (t) => context.some((w) => w.startsWith(t)) || (REGION_ABBR[t]?.split(" ").every((w) => context.includes(w)) ?? false);
  return query.slice(name.length + 1).split(" ").every(has);
}

// Rough distance in km from a point to a box (0 inside it).
function distanceKm([lon, lat], [w, s, e, n]) {
  const dx = Math.max(w - lon, 0, lon - e) * Math.cos((lat * Math.PI) / 180);
  const dy = Math.max(s - lat, 0, lat - n);
  return Math.hypot(dx, dy) * 111;
}

// The gap between two boxes, in km (0 if they touch or overlap).
function boxDistanceKm([w1, s1, e1, n1], [w2, s2, e2, n2]) {
  const lat = (Math.max(s1, s2) + Math.min(n1, n2)) / 2;
  const dx = Math.max(w1 - e2, 0, w2 - e1) * Math.cos((lat * Math.PI) / 180);
  const dy = Math.max(s1 - n2, 0, s2 - n1);
  return Math.hypot(dx, dy) * 111;
}

function score(place, query, near) {
  const name = normalize(place.name);
  const typed = compact(query).length;
  // q and p are tenths of a power of ten of QRank and population (places.js).
  // (+1 for a name the query starts as whole words: of one place's names,
  // "ubc" is UBC Vancouver rather than UBCV.)
  let s = place.q * 3 + place.p * 0.6 + (`${name} `.startsWith(`${query} `) ? 1 : 0);
  // The whole name typed: worth more the longer it is. "paris" is Paris, but
  // "san" is more likely San Francisco than San, Mali.
  if (compact(name) === compact(query)) s += Math.min(120, 30 * (typed - 1));
  // Nearby places first: up to the gap between a town and a world capital.
  if (near) s += Math.max(0, 90 - 22.5 * Math.log10(1 + distanceKm(near, place.bbox)));
  return s;
}

/**
 * A place found by searchPlaces.
 * @typedef {object} Place
 * @property {string} osm  e.g. "r2062153": boundaryOf(osm) for its outline. "r" a
 *   relation, "w" a way, "n" a place OSM only has as a point (no outline)
 * @property {string} name  the place's name ("Munich")
 * @property {string} [matched]  the other name the query found it by, if any ("München")
 * @property {string} kind  one of KINDS, e.g. "city"
 * @property {string} context  where it is, e.g. "Ontario, Canada"
 * @property {[number, number, number, number]} bbox  [west, south, east, north], to 3 decimals
 * @property {number} q  how well known it is: its QRank bucket
 * @property {number} p  its population bucket
 * @property {string} wikidata  e.g. "Q200166", or ""
 * @property {string} display  where `name` isn't the name the index has it under, `name` again; else ""
 */

/**
 * Search places by name, as you type.
 *
 * @param {string} query  e.g. "waterl", "waterloo ontario", "victoria bc"
 * @param {object} [opts]
 * @param {number} [opts.limit=8]
 * @param {[number, number]} [opts.near]  [lon, lat]: favour places near it (a map's centre, say)
 * @param {{bbox: [number, number, number, number], km: number}} [opts.within]  only places within
 *   `km` of this box [w, s, e, n]: the neighbours of an area, not namesakes
 *   abroad
 * @param {(place: Place, ctx: {query: string, exact: Place[]}) => number} [opts.adjust]
 *   points to add to a place's score, to rank for an application: `exact`
 *   holds the places found whose name is the whole query. (The score is
 *   about 3 points per tenth of a power of ten of QRank.)
 * @param {(place: Place) => boolean} [opts.filter]  keep only the places
 *   it accepts (as returned: see below), before the limit: e.g.
 *   `(p) => ["country", "region"].includes(p.kind)`
 * @param {typeof fetch} [opts.fetch]
 * @param {string} [opts.index]  URL of the pointer naming the index file
 *   (default PLACES)
 * @returns {Promise<Place[]>} places, best first, each once. Empty for a
 *   query of one letter or digit.
 */
export async function searchPlaces(query, { limit = 8, near, within, adjust, filter, fetch: fetchFn = globalThis.fetch, index = PLACES } = {}) {
  const q = normalize(query);
  const c = compact(q);
  if (!c || /^[a-z0-9]$/.test(c)) return []; // wait for a second letter
  // "The" may or may not be part of the name: the Hague is "The Hague", the
  // Annex is "Annex" (OSM's names of neighbourhoods mostly go without it).
  const queries = /^the ./.test(q) ? [q, q.slice(4)] : [q];
  const hits = []; // { p, q: the query it matched }
  // An index open while a new build went out may be gone, or a pointer
  // kept a while (the command line's) name one: the pointer is read again, once.
  for (let attempt = 0; ; attempt++) {
    const opening = loadIndex(index, fetchFn);
    try {
      const idx = await opening;
      if (!idx) return [];
      for (const query of queries) {
        const { records } = await idx.lookup(query);
        for (const r of records) {
          const p = parsePlace(r.text);
          if (matches(p, query)) hits.push({ p, q: query });
        }
      }
      break;
    } catch (err) {
      if (attempt > 0) throw err;
      hits.length = 0;
      const indexes = indexCache.get(fetchFn);
      if (indexes?.get(index) === opening) indexes.delete(index);
    }
  }
  const exact = hits.filter((h) => compact(normalize(h.p.name)) === compact(h.q)).map((h) => h.p);
  const seen = new Set();
  return hits
    .map(({ p, q: query }) => ({ p, s: score(p, query, near) + (adjust ? adjust(p, { query, exact }) : 0) }))
    .sort((a, b) => b.s - a.s || (a.p.osm < b.p.osm ? -1 : 1))
    .map((x) => x.p)
    // A place found under two of its names (UBCV, UBC Vancouver) once,
    // under the better match.
    .filter((p) => !seen.has(p.osm) && seen.add(p.osm))
    .filter((p) => !within || boxDistanceKm(p.bbox, within.bbox) < within.km)
    .map(shown)
    .filter((p) => !filter || filter(p))
    .slice(0, limit);
}

// A place found under another of its names, as the place: its name to show
// ("Munich"), and the name it was found by (matched: "München").
const shown = (p) => (p.display ? { ...p, name: p.display, matched: p.name } : p);

// Per fetch function, then per pointer URL.
const indexCache = new WeakMap();

function loadIndex(url, fetchFn) {
  if (!indexCache.has(fetchFn)) indexCache.set(fetchFn, new Map());
  const indexes = indexCache.get(fetchFn);
  if (!indexes.has(url)) {
    // (Not from the browser's cache: a new build may be out.)
    const p = Promise.resolve(fetchFn(url, { cache: "no-cache" }))
      .then((res) => {
        if (res.status === 404) return null; // no index: no places
        if (!res.ok) throw new Error(`place index: HTTP ${res.status} for ${url}`);
        return res.json();
      })
      .then((info) => info && openPlaces(info.url, { fetch: fetchFn }));
    p.catch(() => indexes.delete(url));
    indexes.set(url, p);
  }
  return indexes.get(url);
}
