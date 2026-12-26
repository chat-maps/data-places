/**
 * A line's box, [w, s, e, n].
 * @param {string} line
 * @returns {number[]}
 */
export function lineBox(line: string): number[];
/**
 * The cell a line goes in: { zoom, number } (number: row * 2^zoom + column).
 * @param {string} line
 * @param {number} maxZoom
 * @returns {{zoom: number, number: number}}
 */
export function cellOf(line: string, maxZoom: number): {
    zoom: number;
    number: number;
};
/**
 * The cells, at a zoom, that may hold lines whose box meets bbox: those
 * meeting it, and the ones around them.
 * @param {number[]} bbox  [w, s, e, n]
 * @param {number} z
 * @returns {(number: number) => boolean}
 */
export function cellsFor([w, s, e, n]: number[], z: number): (number: number) => boolean;
/**
 * Whether a line's box meets bbox (touching counts).
 * @param {string} line
 * @param {number[]} bbox  [w, s, e, n]
 */
export function meets(line: string, [w, s, e, n]: number[]): boolean;
/**
 * The lines of a cell file whose box meets bbox, read by range: the header
 * and directory, then the cells that may hold them, as few requests as the
 * cells' places allow (cells at most `gap` bytes apart are read together).
 * @param {string} url  the cell file (the pointer's `cells`)
 * @param {number[] | number[][]} bbox  [w, s, e, n], or several: the lines that
 *   meet any of them, each once
 * @param {{fetch?: typeof fetch, gap?: number}} [opts]
 * @returns {Promise<{meta: object, lines: string[], bytes: number}>}  meta: the
 *   file's; bytes: how many were read
 */
export function linesIn(url: string, bbox: number[] | number[][], { fetch, gap }?: {
    fetch?: typeof globalThis.fetch;
    gap?: number;
}): Promise<{
    meta: object;
    lines: string[];
    bytes: number;
}>;
/** The cell file's format id, in its meta. */
export const CELL_FORMAT: "place-cells-1";
export const CELL_MAGIC: number[];
export const CELL_VERSION: 1;
export const CELL_HEADER_BYTES: 16;
export function boxesOf(region: number[] | number[][]): number[][];
