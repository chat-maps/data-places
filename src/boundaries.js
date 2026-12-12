// Places' outlines from the published boundary file (tools/boundaries.mjs
// writes it): the pointer boundaries.json names the current build's
// FlatGeobuf (boundaries-<hash>.fgb) and its id index (.idx, a line per
// feature, "r123\t<offset>\t<length>", sorted by id, in pages the pointer
// lists). Once the pointer and the file's header are in, an outline is two
// small reads: its page of the id index, and its feature.
//
//   import { boundaryOf, parentsOf } from "data-places";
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
const summary = (p) =>
  typeof p === "string"
    ? { osm: p } // (builds before summaries listed ids only)
    : { osm: p[0], name: p[1], kind: p[2], bbox: p.slice(3, 7), centre: p.slice(7, 9) };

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
      // The header only, not the spatial index after it (40 MB).
      const header = readHeader(await range(fetchFn, url, 0, pointer.headerBytes));
      return { pointer, header, url, idx: base + pointer.idx, pages: new Map() };
    })();
    p.catch(() => byBase.delete(base)); // try again next time
    byBase.set(base, p);
  }
  return byBase.get(base);
}

// Where a feature's bytes are, from its page of the id index: [offset, length] or null.
async function locate(fetchFn, build, osm) {
  const { pointer, pages } = build;
  // The last page whose first id is at most osm.
  let lo = 0, hi = pointer.pages.length - 1;
  if (hi < 0 || osm < pointer.pages[0][0]) return null;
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
  for (const line of await pages.get(lo)) {
    const [id, offset, length] = line.split("\t");
    if (id === osm) return [Number(offset), Number(length)];
  }
  return null;
}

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
 * A page open while a new build went out may hold an old pointer: its
 * files gone, or another place's bytes where this one's were. Either way
 * the pointer is read again, once.
 *
 * @param {string} osm  e.g. "r2062153", as searchPlaces gives it
 * @param {object} [opts]
 * @param {typeof fetch} [opts.fetch]
 * @param {string} [opts.base]  where the pointer and files are (default BOUNDARIES)
 * @param {number} [opts.maxBytes]  null for a feature bigger than this (a long coastline: slow to fetch)
 * @returns {Promise<object|null>}  Throws when the file can't be read.
 */
export async function boundaryOf(osm, { fetch: fetchFn = globalThis.fetch, base = BOUNDARIES, maxBytes = Infinity } = {}) {
  for (let attempt = 0; ; attempt++) {
    const opening = openBuild(fetchFn, base);
    const build = await opening;
    try {
      const at = await locate(fetchFn, build, osm);
      if (!at || at[1] > maxBytes) return null;
      const f = readFeature(await range(fetchFn, build.url, at[0], at[1]), build.header);
      if (f.properties.osm !== osm) throw new Error(`boundary file: ${osm} read as ${f.properties.osm}`);
      for (const k of JSON_PROPERTIES) if (typeof f.properties[k] === "string") f.properties[k] = JSON.parse(f.properties[k]);
      for (const k of LISTS) f.properties[k] = f.properties[k]?.map(summary);
      if (!listsRead.has(fetchFn)) listsRead.set(fetchFn, new Map());
      const { parents = [], children = [], neighbours = [] } = f.properties;
      listsRead.get(fetchFn).set(`${base}|${osm}`, { parents, children, neighbours });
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
 * @property {number[]} bbox  [west, south, east, north]
 * @property {number[]} centre  [lon, lat]: the point furthest inside its outline, where a label sits best
 */

/**
 * The places around a place, nearest first (its country among them).
 * @param {string} osm
 * @param {object} [opts]  as for boundaryOf
 * @returns {Promise<PlaceSummary[]|null>}  null if the place has no boundary
 */
export async function parentsOf(osm, opts = {}) {
  return related(osm, "parents", opts);
}

/**
 * The places next to a place: of its admin level (or, for a part of a
 * place, its set), sharing a stretch of border.
 * @param {string} osm
 * @param {object} [opts]  as for boundaryOf
 * @returns {Promise<PlaceSummary[]|null>}  null if the place has no boundary
 */
export async function neighboursOf(osm, opts = {}) {
  return related(osm, "neighbours", opts);
}

/**
 * The places inside a place whose nearest parent it is: a country's regions,
 * a county's towns, a city's districts, parks and universities, of mixed
 * kinds (filter by kind).
 * @param {string} osm
 * @param {object} [opts]  as for boundaryOf
 * @returns {Promise<PlaceSummary[]|null>}  null if the place has no boundary
 */
export async function childrenOf(osm, opts = {}) {
  return related(osm, "children", opts);
}

// One of a place's lists, from its feature: not read again if it has been.
async function related(osm, list, opts) {
  const key = `${opts.base ?? BOUNDARIES}|${osm}`;
  const read = listsRead.get(opts.fetch ?? globalThis.fetch);
  if (read?.has(key)) return read.get(key)[list];
  const f = await boundaryOf(osm, opts);
  return f ? f.properties[list] ?? [] : null;
}
