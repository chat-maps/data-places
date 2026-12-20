/** Lowercase, strip accents, and reduce to space-separated words (any script). */
export function normalize(s: any): string;
/**
 * A line's score in the index, for ranking: how well known it is, 5 points
 * per QRank bucket and 1 per population bucket, in hundreds; then, to break
 * ties, how big its box is (0-99). The index doesn't store it either.
 */
export function placeScore(line: any): number;
/**
 * Open a place index file (the url the pointer names) for lookups: a
 * prefixshards index whose rows are place lines. One request.
 * @param {string} url
 * @param {{fetch?: typeof fetch, initialBytes?: number}} [opts]
 */
export function openPlaces(url: string, { fetch, initialBytes }?: {
    fetch?: typeof globalThis.fetch;
    initialBytes?: number;
}): Promise<{
    url: any;
    get: (...args: any[]) => any;
    chunks: any[];
    whole: Uint8Array<any>;
    blobs: Map<any, any>;
    contents(raw: any, at: any): void;
    firsts: string[];
    shards: {
        first: string;
        offset: number;
        length: number;
    }[];
    summary: Map<string, any>;
    lookup(text: string): Promise<{
        query: string;
        complete: boolean;
        records: {
            key: any;
            score: any;
            text: any;
            get data(): Uint8Array<ArrayBuffer>;
        }[];
    }>;
    parse(raw: any): {
        copies: any;
        rows: any;
    };
    rows(blobs: any): Promise<any[]>;
    blobsAt(blobs: any): Promise<any[]>;
    read(offset: any, length: any, short?: boolean): Promise<any>;
}>;
/** A line as { osm, name, kind, context, bbox: [w, s, e, n], q, p, wikidata, display } ("" where none). */
export function parsePlace(line: any): {
    osm: any;
    name: any;
    kind: string;
    context: any;
    bbox: any[];
    q: number;
    p: number;
    wikidata: any;
    display: any;
};
/**
 * The line format's id, stored in the index file's meta. Bump it with any
 * change to the columns, placeKey or placeScore: openPlaces then refuses
 * files built with another, rather than misreading them.
 */
export const PLACE_FORMAT: "places-1";
/** The pointer to the current place index ({ url, cells, source, timestamp }; cells: its cell file, src/cells.js), which the Place index workflow writes. */
export const PLACES: "https://files.furfle.com/site/places/latest.json";
export const KINDS: string[];
export function placeKey(line: any): any;
