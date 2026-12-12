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
export function searchPlaces(query: string, { limit, near, within, adjust, filter, fetch: fetchFn, index }?: {
    limit?: number;
    near?: [number, number];
    within?: {
        bbox: [number, number, number, number];
        km: number;
    };
    adjust?: (place: Place, ctx: {
        query: string;
        exact: Place[];
    }) => number;
    filter?: (place: Place) => boolean;
    fetch?: typeof fetch;
    index?: string;
}): Promise<Place[]>;
/** Abbreviations of regions and countries, as typed after a place's name ("victoria bc"). */
export const REGION_ABBR: {
    [k: string]: string;
};
/**
 * A place found by searchPlaces.
 */
export type Place = {
    /**
     * e.g. "r2062153": boundaryOf(osm) for its outline. "r" a
     * relation, "w" a way, "n" a place OSM only has as a point (no outline)
     */
    osm: string;
    /**
     * the place's name ("Munich")
     */
    name: string;
    /**
     * the other name the query found it by, if any ("München")
     */
    matched?: string;
    /**
     * one of KINDS, e.g. "city"
     */
    kind: string;
    /**
     * where it is, e.g. "Ontario, Canada"
     */
    context: string;
    /**
     * [west, south, east, north], to 3 decimals
     */
    bbox: [number, number, number, number];
    /**
     * how well known it is: its QRank bucket
     */
    q: number;
    /**
     * its population bucket
     */
    p: number;
    /**
     * e.g. "Q200166", or ""
     */
    wikidata: string;
    /**
     * where `name` isn't the name the index has it under, `name` again; else ""
     */
    display: string;
};
