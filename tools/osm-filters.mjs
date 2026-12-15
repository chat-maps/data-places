// The places build's two osmium tags-filter passes over the planet extract,
// and the extract's own filter: both together. An object either pass keeps is
// in the extract, with what it refers to, so each pass finds there what it
// would in the planet. tools/make-extract.sh makes the extract with it.
//   node tools/osm-filters.mjs   (the extract's filter, an expression a line)
import { pathToFileURL } from "node:url";

/** Boundaries and places: the place index's and the boundary file's. */
export const PLACES_FILTER = ["nwr/boundary=administrative", "nwr/place"];

/** Destinations: parks, universities and ski areas. */
export const DESTINATIONS_FILTER = [
  "wr/landuse=winter_sports",
  "wr/amenity=university",
  "wr/leisure=park,nature_reserve",
  "wr/boundary=national_park,protected_area",
  "wr/sport=skiing",
  "r/site=piste",
];

/** The extract's: both passes'. */
export const EXTRACT_FILTER = [...PLACES_FILTER, ...DESTINATIONS_FILTER];

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(EXTRACT_FILTER.join("\n"));
}
