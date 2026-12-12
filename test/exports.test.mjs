// The package's one entry point: what it exports, and that nothing else can
// be imported (prefixshards, the line format, the readers are internal).

import { test } from "node:test";
import assert from "node:assert/strict";

test("data-places exports the public API, and only that", async () => {
  const m = await import("data-places");
  assert.deepEqual(Object.keys(m).sort(), ["BOUNDARIES", "KINDS", "PLACES", "REGION_ABBR", "boundaryOf", "childrenOf", "neighboursOf", "normalize", "parentsOf", "placeOf", "searchPlaces"]);
  for (const path of ["data-places/places", "data-places/search", "data-places/boundaries", "data-places/prefixshards", "data-places/prefixshards/build", "data-places/fgb", "data-places/src/places.js"]) {
    await assert.rejects(import(path), /ERR_PACKAGE_PATH_NOT_EXPORTED|not exported/, path);
  }
});
