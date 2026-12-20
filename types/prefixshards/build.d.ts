/**
 * Build an index file.
 *
 * The defaults favour few requests over few bytes (hosts such as S3 and R2
 * bill by the request): a lookup reads up to 256 KB, and is complete a
 * letter or two sooner for it, so later keystrokes need no request.
 *
 * @param {Iterable<string>} rows  Lines of text, without line breaks:
 *   returned as is.
 * @param {object} opts
 * @param {(row: string) => string} opts.keyOf  A row's key: the text to find
 *   it by (normalized here). The reader needs the same function.
 * @param {(row: string) => number} opts.scoreOf  A row's score: a
 *   non-negative integer; higher ranks first. The reader needs the same
 *   function.
 * @param {object} [opts.meta]  JSON stored in the file, returned by the reader.
 * @param {number} [opts.shardBytes=65536]  The rows, in key order, are cut
 *   into shards of at most this, compressed (a row bigger than that gets a
 *   shard to itself).
 * @param {number} [opts.summaryBytes=262144]  A prefix whose shards take
 *   more than this gets a summary: its best rows, read in their place.
 * @param {number} [opts.k=1000]  Rows in a summary.
 * @returns {Uint8Array}
 */
export function build(rows: Iterable<string>, { meta, shardBytes, summaryBytes, k, keyOf, scoreOf }?: {
    keyOf: (row: string) => string;
    scoreOf: (row: string) => number;
    meta?: object;
    shardBytes?: number;
    summaryBytes?: number;
    k?: number;
}): Uint8Array;
