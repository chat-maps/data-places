// data-places: search places as you type, and get their outlines, from
// OpenStreetMap data published as static files (no server, no API key).
//
//   import { searchPlaces, boundaryOf } from "data-places";
//   const [place] = await searchPlaces("kitchener");
//   const outline = await boundaryOf(place.osm); // a GeoJSON Feature, or null
//
// Everything else in this package is internal.

export { searchPlaces, placeOf, REGION_ABBR } from "./search.js";
export { boundaryOf, parentsOf, neighboursOf, childrenOf, BOUNDARIES } from "./boundaries.js";
export { KINDS, PLACES, normalize } from "./places.js";
