// Places' outlines from the published boundary file (tools/boundaries.mjs
// writes it): the pointer boundaries.json names the current build's
// FlatGeobuf (boundaries-<hash>.fgb) and its id index (.idx, a line per
// feature, "r123\t<offset>\t<length>", sorted by id, in pages the pointer
// lists). Once the pointer and the file's header are in, an outline is two
// small reads: its page of the id index, and its feature.
//
//   import { boundaryOf, parentsOf } from "@cldellow/places";
//   const f = await boundaryOf("r2062153"); // Kitchener: a GeoJSON Feature
//   await parentsOf("r2062153"); // [{ osm: "r2062151", name: "Region of Waterloo", kind, bbox, centre }, ...], nearest first

import { readHeader, readFeature } from "./fgb.js";

/** Where the current build's pointer is (boundaries.json), and its files. */
export const BOUNDARIES = "https://files.furfle.com/site/boundaries/";

// Properties stored as JSON text (FlatGeobuf's are flat), returned parsed.
const JSON_PROPERTIES = ["tags", "parents", "children", "neighbours", "sets"];
// The lists of related places: stored as rows, [osm, name, kind, w, s, e,
// n, lon, lat], given as PlaceSummary objects.
const LISTS = ["parents", "children", "neighbours"];
const summary = ([osm, name, kind, w, s, e, n, lon, lat]) => ({ osm, name, kind, bbox: [w, s, e, n], centre: [lon, lat] });

// The open build (pointer, header, pages read), per fetch function and address.
const opened = new WeakMap();
// Each place's lists (parents, children, neighbours) as read, per fetch
// function, by address and id: so parentsOf and the rest needn't read a big
// outline again.
const listsRead = new WeakMap();

/** `len` bytes from `offset`, refused unless the server sends just those (not the whole 2 GB file). */
async function range(fetchFn, url, offset, len) {
  const res = await fetchFn(url, { headers: { Range: `bytes=${offset}-${offset + len - 1}` } });
  if (res.status !== 206) {
    res.body?.cancel?.();
    throw new Error(`${url}: no byte ranges (HTTP ${res.status})`);
  }
  return new Uint8Array(await res.arrayBuffer());
}

function openBuild(fetchFn, base) {
  const byBase = opened.get(fetchFn) || new Map();
  opened.set(fetchFn, byBase);
  if (!byBase.has(base)) {
    const p = (async () => {
      // (Not from the browser's cache: a new build may be out.)
      const res = await fetchFn(base + "boundaries.json", { cache: "no-cache" });
      if (!res.ok) throw new Error(`${base}boundaries.json: HTTP ${res.status}`);
      const pointer = await res.json();
      const url = base + pointer.fgb;
      // The header: in the pointer, or (builds before it was) its bytes
      // only, not the spatial index after them (40 MB).
      const bytes = pointer.header
        ? Uint8Array.from(atob(pointer.header), (c) => c.charCodeAt(0))
        : await range(fetchFn, url, 0, pointer.headerBytes);
      const header = readHeader(bytes);
      return { pointer, header, url, idx: base + pointer.idx, pages: new Map() };
    })();
    p.catch(() => byBase.delete(base)); // try again next time
    byBase.set(base, p);
  }
  return byBase.get(base);
}

// The id index's lines for an id, from its page: [{ offset, length, osm,
// kind, admin_level }], [] if none. An OSM id has one; a Wikidata item one
// per feature drawn for it, best first.
async function locate(fetchFn, build, osm) {
  const { pointer, pages } = build;
  // The last page whose first id is at most osm.
  let lo = 0, hi = pointer.pages.length - 1;
  if (hi < 0 || osm < pointer.pages[0][0]) return [];
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (pointer.pages[mid][0] <= osm) lo = mid;
    else hi = mid - 1;
  }
  if (!pages.has(lo)) {
    const start = pointer.pages[lo][1], end = lo + 1 < pointer.pages.length ? pointer.pages[lo + 1][1] : pointer.idxBytes;
    const p = range(fetchFn, build.idx, start, end - start).then((b) => new TextDecoder().decode(b).split("\n"));
    p.catch(() => pages.delete(lo));
    pages.set(lo, p);
  }
  const found = [];
  for (const line of await pages.get(lo)) {
    const [id, offset, length, of = id, kind = "", level = ""] = line.split("\t");
    if (id === osm) found.push({ offset: Number(offset), length: Number(length), osm: of, kind, admin_level: level === "" ? null : Number(level) });
  }
  return found;
}

// A Wikidata item ("Q64"): looked up as one.
const ITEM = /^[Qq]\d+$/;

/**
 * Options for boundaryOf, parentsOf, childrenOf and neighboursOf.
 * @typedef {object} BoundaryOptions
 * @property {typeof fetch} [fetch]  the fetch to read with (default globalThis.fetch)
 * @property {string} [base]  where the pointer and files are (default BOUNDARIES)
 * @property {number} [maxBytes]  null for a feature bigger than this (a long coastline: slow to fetch)
 * @property {(candidates: Candidate[]) => Candidate | string | null | undefined} [pick]
 *   for a Wikidata item: which of its features, given them best first: one of
 *   them (or its osm id); nothing for none of them (then null)
 */

/**
 * One of the features OSM draws a Wikidata item as.
 * @typedef {object} Candidate
 * @property {string} osm  e.g. "r2768921"
 * @property {string} kind  e.g. "city", "district"
 * @property {number|null} admin_level
 */

/**
 * @typedef {{type: "Polygon", coordinates: number[][][]} | {type: "MultiPolygon", coordinates: number[][][][]}} Outline
 */

/**
 * A town's parts of one kind (its districts, say) that between them cover it.
 * @typedef {object} PartSet
 * @property {string} set  e.g. "L10": the parts' admin level, or kind
 * @property {string} kind
 * @property {number} count
 * @property {number} coverage  how much of the town they cover, 0-1
 * @property {string[]} ids
 * @property {{id: string, name: string|null, name_en: string|null, lon: number, lat: number, km2: number}[]} parts
 */

/**
 * @typedef {object} BoundaryProperties
 * @property {string} osm  e.g. "r2062153"
 * @property {string|null} name  its OSM name, in the local language
 * @property {string|null} name_en
 * @property {string} kind  e.g. "country", "region", "city", "park": one of KINDS
 * @property {number|null} admin_level
 * @property {string|null} wikidata  e.g. "Q200166"
 * @property {number|null} population
 * @property {number|null} qrank  how well known it is (Wikidata page views)
 * @property {Record<string, string>} tags  every OSM tag
 * @property {number} centre_lon  with centre_lat, the point furthest inside it, where a label sits best
 * @property {number} centre_lat
 * @property {number} [label_lon]  with label_lat, OSM's label point, if it has one
 * @property {number} [label_lat]
 * @property {PlaceSummary[]} parents  the places around it, nearest first
 * @property {PlaceSummary[]} children
 * @property {PlaceSummary[]} neighbours  places of its level it shares a border with
 * @property {PartSet[]} [sets]  for towns, their parts
 * @property {Candidate[]} [alternatives]  looked up by Wikidata item: its other features
 */

/**
 * A place's outline: a GeoJSON Feature.
 * @typedef {object} BoundaryFeature
 * @property {"Feature"} type
 * @property {Outline} geometry
 * @property {BoundaryProperties} properties
 */

/**
 * A place's feature from the boundary file: a GeoJSON Feature, its geometry
 * a (Multi)Polygon and its properties osm, name, name_en, kind, admin_level,
 * wikidata, population, qrank, tags (every OSM tag), centre_lon and
 * centre_lat (the point furthest inside it), label_lon and label_lat (OSM's
 * label point, if it has one), parents (the places around it, nearest
 * first), children, neighbours (places of its level it shares a border
 * with), each a list of PlaceSummary, and, for towns, sets (their parts);
 * or null if it has none (a place known only as a point, "n123").
 *
 * By Wikidata item ("Q200166") too. Where OSM draws an item more than once
 * (Kraków the city and the district around it), the best of them: the
 * best kind (a town over the municipality around it, over a park, over a
 * part of a place), then a relation over a way, then the biggest: the one
 * searchPlaces gives for that item. Or the one `pick` chooses, knowing what
 * you want upfront (one read, not the best's and then yours):
 *
 *   boundaryOf("Q123", { pick: (cands) => cands.find((c) => c.kind === "county") })
 *
 * Looked up by item, its properties also have `alternatives`: the item's
 * other features, as `pick` is given them ([] if it has only the one).
 *
 * A page open while a new build went out may hold an old pointer: its
 * files gone, or another place's bytes where this one's were. Either way
 * the pointer is read again, once.
 *
 * @param {string} osm  e.g. "r2062153", as searchPlaces gives it, or a Wikidata item, "Q200166"
 * @param {BoundaryOptions} [opts]
 * @returns {Promise<BoundaryFeature|null>}  Throws when the file can't be read.
 */
export async function boundaryOf(osm, { fetch: fetchFn = globalThis.fetch, base = BOUNDARIES, maxBytes = Infinity, pick } = {}) {
  const item = ITEM.test(osm);
  if (item) osm = osm.toUpperCase();
  for (let attempt = 0; ; attempt++) {
    const opening = openBuild(fetchFn, base);
    const build = await opening;
    try {
      const found = await locate(fetchFn, build, osm);
      let at = found[0];
      const candidates = found.map(({ osm, kind, admin_level }) => ({ osm, kind, admin_level }));
      if (item && pick && found.length) {
        const choice = pick(candidates);
        const want = typeof choice === "string" ? choice : choice?.osm;
        at = found.find((x) => x.osm === want);
      }
      if (!at || at.length > maxBytes) return null;
      const f = readFeature(await range(fetchFn, build.url, at.offset, at.length), build.header);
      if (f.properties.osm !== at.osm) throw new Error(`boundary file: ${at.osm} read as ${f.properties.osm}`);
      for (const k of JSON_PROPERTIES) if (typeof f.properties[k] === "string") f.properties[k] = JSON.parse(f.properties[k]);
      for (const k of LISTS) f.properties[k] = f.properties[k]?.map(summary);
      if (item) f.properties.alternatives = candidates.filter((c) => c.osm !== at.osm);
      if (!listsRead.has(fetchFn)) listsRead.set(fetchFn, new Map());
      const { parents = [], children = [], neighbours = [] } = f.properties;
      listsRead.get(fetchFn).set(`${base}|${at.osm}`, { parents, children, neighbours });
      return f;
    } catch (err) {
      if (attempt > 0) throw err;
      // Forget this build (unless another call has already) and read the pointer again.
      if (opened.get(fetchFn)?.get(base) === opening) opened.get(fetchFn).delete(base);
    }
  }
}

/**
 * A place in a list of the places related to another (parents, children,
 * neighbours): enough to list it, draw it as a box and label it without
 * reading its own feature (boundaryOf(summary.osm) for its outline).
 * @typedef {object} PlaceSummary
 * @property {string} osm  e.g. "r2062151"
 * @property {string|null} name
 * @property {string} kind
 * @property {[number, number, number, number]} bbox  [west, south, east, north]
 * @property {[number, number]} centre  [lon, lat]: the point furthest inside its outline, where a label sits best
 */

/**
 * The places around a place, nearest first (its country among them).
 * @param {string} osm  or a Wikidata item, as for boundaryOf
 * @param {BoundaryOptions} [opts]
 * @returns {Promise<PlaceSummary[]|null>}  null if the place has no boundary
 */
export async function parentsOf(osm, opts = {}) {
  return related(osm, "parents", opts);
}

/**
 * The places next to a place: of its admin level (or, for a part of a
 * place, its set), sharing a stretch of border.
 * @param {string} osm  or a Wikidata item, as for boundaryOf
 * @param {BoundaryOptions} [opts]
 * @returns {Promise<PlaceSummary[]|null>}  null if the place has no boundary
 */
export async function neighboursOf(osm, opts = {}) {
  return related(osm, "neighbours", opts);
}

/**
 * The places inside a place whose nearest parent it is: a country's regions,
 * a county's towns, a city's districts, parks and universities, of mixed
 * kinds (filter by kind).
 * @param {string} osm  or a Wikidata item, as for boundaryOf
 * @param {BoundaryOptions} [opts]
 * @returns {Promise<PlaceSummary[]|null>}  null if the place has no boundary
 */
export async function childrenOf(osm, opts = {}) {
  return related(osm, "children", opts);
}

// One of a place's lists, from its feature: not read again if it has been.
async function related(osm, list, opts) {
  const key = `${opts.base ?? BOUNDARIES}|${osm}`;
  const read = listsRead.get(opts.fetch ?? globalThis.fetch);
  if (!ITEM.test(osm) && read?.has(key)) return read.get(key)[list];
  const f = await boundaryOf(osm, opts);
  return f ? f.properties[list] ?? [] : null;
}
