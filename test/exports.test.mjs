// The package's one entry point: what it exports, and that nothing else can
// be imported (prefixshards, the line format, the readers are internal).

import { test } from "node:test";
import assert from "node:assert/strict";

test("@cldellow/places exports the public API, and only that", async () => {
  const m = await import("@cldellow/places");
  assert.deepEqual(Object.keys(m).sort(), ["BOUNDARIES", "KINDS", "PLACES", "REGION_ABBR", "boundaryOf", "childrenOf", "neighboursOf", "normalize", "parentsOf", "searchPlaces"]);
  for (const path of ["@cldellow/places/places", "@cldellow/places/search", "@cldellow/places/boundaries", "@cldellow/places/prefixshards", "@cldellow/places/prefixshards/build", "@cldellow/places/fgb", "@cldellow/places/src/places.js"]) {
    await assert.rejects(import(path), /ERR_PACKAGE_PATH_NOT_EXPORTED|not exported/, path);
  }
});
