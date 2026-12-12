/**
 * Open an index file over HTTP. Only `Range: bytes=a-b` requests are sent, so
 * a cross-origin server needs no preflight. A server that ignores Range and
 * sends the whole file works too: it is downloaded once.
 *
 * @param {string} url  Give each build its own URL: shards read from two
 *   builds would not fit together.
 * @param {object} [opts]
 * @param {typeof fetch} [opts.fetch]
 * @param {number} [opts.initialBytes=16384]  The first request; it usually
 *   holds the whole table of contents (more is read if not).
 * @param {(row: string) => string} opts.keyOf  The build's keyOf.
 * @param {(row: string) => number} opts.scoreOf  The build's scoreOf.
 */
export function open(url: string, { fetch, initialBytes, keyOf, scoreOf }?: {
    fetch?: typeof globalThis.fetch;
    initialBytes?: number;
    keyOf: (row: string) => string;
    scoreOf: (row: string) => number;
}): Promise<Index>;
export { normalize };
declare class Index {
    constructor(url: any, fetch: any);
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
    /**
     * Find rows by the start of their key.
     * @param {string} text  normalized here
     * @returns {Promise<{query: string, complete: boolean, records: Record[]}>}
     *   records, best first: those whose key starts with the query, and those
     *   whose key the query starts with ("jasper alberta" finds "Jasper").
     *   When complete is false, only the best of the first kind are there.
     */
    lookup(text: string): Promise<{
        query: string;
        complete: boolean;
        records: Record[];
    }>;
    parse(raw: any): {
        copies: any;
        rows: any;
    };
    /** The rows of shards or summaries (each once: without copies), as {key, score, text}. */
    rows(blobs: any): Promise<any[]>;
    blobsAt(blobs: any): Promise<any[]>;
    read(offset: any, length: any, short?: boolean): Promise<any>;
}
import { normalize } from "./normalize.js";
/** One row of the index. */
declare class Record {
    constructor(key: any, score: any, text: any);
    key: any;
    score: any;
    text: any;
    /** the data as UTF-8 bytes */
    get data(): Uint8Array<ArrayBuffer>;
}
