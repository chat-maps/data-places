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
export function boundaryOf(osm: string, { fetch: fetchFn, base, maxBytes, pick }?: BoundaryOptions): Promise<BoundaryFeature | null>;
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
export function parentsOf(osm: string, opts?: BoundaryOptions): Promise<PlaceSummary[] | null>;
/**
 * The places next to a place: of its admin level (or, for a part of a
 * place, its set), sharing a stretch of border.
 * @param {string} osm  or a Wikidata item, as for boundaryOf
 * @param {BoundaryOptions} [opts]
 * @returns {Promise<PlaceSummary[]|null>}  null if the place has no boundary
 */
export function neighboursOf(osm: string, opts?: BoundaryOptions): Promise<PlaceSummary[] | null>;
/**
 * The places inside a place whose nearest parent it is: a country's regions,
 * a county's towns, a city's districts, parks and universities, of mixed
 * kinds (filter by kind).
 * @param {string} osm  or a Wikidata item, as for boundaryOf
 * @param {BoundaryOptions} [opts]
 * @returns {Promise<PlaceSummary[]|null>}  null if the place has no boundary
 */
export function childrenOf(osm: string, opts?: BoundaryOptions): Promise<PlaceSummary[] | null>;
/** Where the current build's pointer is (boundaries.json), and its files. */
export const BOUNDARIES: "https://files.furfle.com/site/boundaries/";
/**
 * Options for boundaryOf, parentsOf, childrenOf and neighboursOf.
 */
export type BoundaryOptions = {
    /**
     * the fetch to read with (default globalThis.fetch)
     */
    fetch?: typeof fetch;
    /**
     * where the pointer and files are (default BOUNDARIES)
     */
    base?: string;
    /**
     * null for a feature bigger than this (a long coastline: slow to fetch)
     */
    maxBytes?: number;
    /**
     * for a Wikidata item: which of its features, given them best first: one of
     * them (or its osm id); nothing for none of them (then null)
     */
    pick?: (candidates: Candidate[]) => Candidate | string | null | undefined;
};
/**
 * One of the features OSM draws a Wikidata item as.
 */
export type Candidate = {
    /**
     * e.g. "r2768921"
     */
    osm: string;
    /**
     * e.g. "city", "district"
     */
    kind: string;
    admin_level: number | null;
};
export type Outline = {
    type: "Polygon";
    coordinates: number[][][];
} | {
    type: "MultiPolygon";
    coordinates: number[][][][];
};
/**
 * A town's parts of one kind (its districts, say) that between them cover it.
 */
export type PartSet = {
    /**
     * e.g. "L10": the parts' admin level, or kind
     */
    set: string;
    kind: string;
    count: number;
    /**
     * how much of the town they cover, 0-1
     */
    coverage: number;
    ids: string[];
    parts: {
        id: string;
        name: string | null;
        name_en: string | null;
        lon: number;
        lat: number;
        km2: number;
    }[];
};
export type BoundaryProperties = {
    /**
     * e.g. "r2062153"
     */
    osm: string;
    /**
     * its OSM name, in the local language
     */
    name: string | null;
    name_en: string | null;
    /**
     * e.g. "country", "region", "city", "park": one of KINDS
     */
    kind: string;
    admin_level: number | null;
    /**
     * e.g. "Q200166"
     */
    wikidata: string | null;
    population: number | null;
    /**
     * how well known it is (Wikidata page views)
     */
    qrank: number | null;
    /**
     * every OSM tag
     */
    tags: Record<string, string>;
    /**
     * with centre_lat, the point furthest inside it, where a label sits best
     */
    centre_lon: number;
    centre_lat: number;
    /**
     * with label_lat, OSM's label point, if it has one
     */
    label_lon?: number;
    label_lat?: number;
    /**
     * the places around it, nearest first
     */
    parents: PlaceSummary[];
    children: PlaceSummary[];
    /**
     * places of its level it shares a border with
     */
    neighbours: PlaceSummary[];
    /**
     * for towns, their parts
     */
    sets?: PartSet[];
    /**
     * looked up by Wikidata item: its other features
     */
    alternatives?: Candidate[];
};
/**
 * A place's outline: a GeoJSON Feature.
 */
export type BoundaryFeature = {
    type: "Feature";
    geometry: Outline;
    properties: BoundaryProperties;
};
/**
 * A place in a list of the places related to another (parents, children,
 * neighbours): enough to list it, draw it as a box and label it without
 * reading its own feature (boundaryOf(summary.osm) for its outline).
 */
export type PlaceSummary = {
    /**
     * e.g. "r2062151"
     */
    osm: string;
    name: string | null;
    kind: string;
    /**
     * [west, south, east, north]
     */
    bbox: [number, number, number, number];
    /**
     * [lon, lat]: the point furthest inside its outline, where a label sits best
     */
    centre: [number, number];
};
