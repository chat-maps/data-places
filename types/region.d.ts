/**
 * A place index of a region's places: every place whose box meets bbox. Its
 * meta is the published index's, with `region: bbox`, and lines and places
 * counting the region's (lines: all of them, short names too). Of several
 * boxes: every place whose box meets any, `region` the box round them all, and
 * `boxes` them (in the pointer too).
 * @param {number[] | number[][]} bbox  [w, s, e, n], or several
 * @param {{index?: string, fetch?: typeof fetch}} [opts]  index: the pointer
 *   (latest.json) of the published index, which must name a cell file
 * @returns {Promise<{bytes: Uint8Array, name: string, pointer: object, lines: number, read: number}>}
 *   name: places-<hash>.bin; pointer: latest.json for it, its url relative
 *   (name), so it works wherever the two are put; lines: how many; read: the
 *   bytes read from the cell file
 */
export function regionIndex(bbox: number[] | number[][], { index, fetch }?: {
    index?: string;
    fetch?: typeof globalThis.fetch;
}): Promise<{
    bytes: Uint8Array;
    name: string;
    pointer: object;
    lines: number;
    read: number;
}>;
