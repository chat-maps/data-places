// @cldellow/places: search places as you type, and get their outlines, from
// OpenStreetMap data published as static files (no server, no API key).
//
//   import { searchPlaces, boundaryOf } from "@cldellow/places";
//   const [place] = await searchPlaces("kitchener");
//   const outline = await boundaryOf(place.osm); // a GeoJSON Feature, or null
//
// Everything else in this package is internal.

export { searchPlaces, REGION_ABBR } from "./search.js";
export { boundaryOf, parentsOf, neighboursOf, childrenOf, BOUNDARIES } from "./boundaries.js";
export { KINDS, PLACES, normalize } from "./places.js";

// The types, for editors and TypeScript (types/, made from these files' comments).
/** @typedef {import("./search.js").Place} Place */
/** @typedef {import("./boundaries.js").BoundaryFeature} BoundaryFeature */
/** @typedef {import("./boundaries.js").BoundaryProperties} BoundaryProperties */
/** @typedef {import("./boundaries.js").BoundaryOptions} BoundaryOptions */
/** @typedef {import("./boundaries.js").Candidate} Candidate */
/** @typedef {import("./boundaries.js").PlaceSummary} PlaceSummary */
/** @typedef {import("./boundaries.js").PartSet} PartSet */
/** @typedef {import("./boundaries.js").Outline} Outline */
