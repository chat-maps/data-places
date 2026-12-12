/** A blob's rows (lines of data) as its text: by column. */
export function toColumns(lines: any): string;
/** A blob's text: its copies, then its own rows. */
export function toBlobText(copies: any, rows: any): string;
/** A blob's text back to { copies, rows }, each a list of lines. */
export function fromBlobText(text: any): {
    copies: any;
    rows: any;
};
/** A blob's text back to its rows' lines. */
export function fromColumns(text: any): any;
/**
 * Compare strings in UTF-8 byte order (which is code point order), not
 * JavaScript's UTF-16 order: they differ where a character above U+FFFF meets
 * one from U+E000 to U+FFFF.
 */
export function compare(a: any, b: any): number;
/**
 * The shards a query for prefix reads, as [first, last] indexes into
 * firsts (the shards' first keys, sorted): from the shard where prefix would
 * sit, through the last one whose first key starts with it.
 */
export function shardRange(firsts: any, prefix: any): number[];
export const MAGIC: number[];
/** The format the builder writes and the reader reads. */
export const VERSION: 1;
export const HEADER_BYTES: 16;
export class Writer {
    buf: Uint8Array<ArrayBuffer>;
    n: number;
    room(k: any): void;
    uint(v: any): void;
    bytes(b: any): void;
    done(): Uint8Array<ArrayBuffer>;
}
export class Reader {
    constructor(buf: any);
    buf: any;
    at: number;
    uint(): number;
    bytes(): any;
}
