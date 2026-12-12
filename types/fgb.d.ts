/** The packed R-tree's size in bytes, for `n` features (0: no index). */
export function indexBytes(n: any, nodeSize: any): number;
/**
 * The header, from the file's first bytes (enough to hold it: `need` says
 * how many when not). `featuresStart`: where the first feature is.
 */
export function readHeader(bytes: any): {
    need: number;
    geometryType?: undefined;
    columns?: undefined;
    count?: undefined;
    nodeSize?: undefined;
    featuresStart?: undefined;
} | {
    geometryType: any;
    columns: {
        name: string;
        type: any;
    }[];
    count: number;
    nodeSize: any;
    featuresStart: number;
    need?: undefined;
};
/**
 * One feature as GeoJSON, from its bytes (without the length in front):
 * `header` from readHeader.
 */
export function readFeature(bytes: any, header: any): {
    type: string;
    properties: {};
    geometry: any;
};
/**
 * Each feature's id (its first column) and bytes in the file, in file order.
 * `read(offset, length)` gives the file's bytes; `size` its length.
 */
export function featureOffsets(read: any, size: any): Generator<{
    id: any;
    offset: number;
    length: number;
}, void, unknown>;
