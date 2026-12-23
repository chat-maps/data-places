# Building and publishing

> [!CAUTION]
> Warning: this file was authored by Claude and not yet reviewed by a human. It's likely accurate, but painful to read.

The package exports `searchPlaces`, `boundaryOf`, `parentsOf`, `neighboursOf`, `childrenOf`, `normalize` (how a query and a name are compared), `KINDS`, `REGION_ABBR`, and the data's addresses `PLACES` and `BOUNDARIES`. Everything else is internal.

## What's here

- **`tools/build-places-osm.mjs`:** the build. It reads the filtered planet extract, writes the place index (`tools/place-index.mjs`, `tools/place-names.mjs`) and the boundary file (`tools/boundaries.mjs`, `tools/place-parts.mjs`, `tools/osm-relations.mjs`), and uses DuckDB as its working database. Its header says what counts as a place.
- **`tools/continents.mjs`:** continents and world regions (Scandinavia, the Balkans, the Nordic countries, the Middle East), as places with outlines. They're unions of OSM's countries and regions, assigned by Wikidata's facts, with a short list of corrections at the top of the file.
- **`tools/continents-wikidata.mjs`:** fetches those Wikidata facts into `tools/continents.json`, which is committed. Run it by hand, before a build, when the facts may have changed: `node tools/continents-wikidata.mjs`. It asks about the countries and regions in the published places table.
- **`tools/osm-filters.mjs`:** the tags the build's two passes over the extract keep, and the extract's own filter, which is both together.
- **`tools/make-extract.sh`:** makes the extract from a planet file.
- **`tools/relayout-place-index.mjs`:** rebuilds the published index from its own lines with the current settings. Use it for a layout or meta change that needs no OSM build. It can't change the line format itself.
- **`src/places.js`:** the index's line format (`KINDS`, `normalize`, `placeKey`, `placeScore`, `parsePlace`), its id `PLACE_FORMAT`, `openPlaces` to read an index file, and `PLACES`, the pointer's address.
- **`src/search.js`:** `searchPlaces(query, { limit, near, within, adjust, filter })`, search as you type over the published index: names matched by their start, narrowed by words of context ("waterloo ontario", "victoria bc"), ranked by QRank and population, whole names typed, and nearness. `adjust` lets an application add its own ranking, and `filter` keep only the places it wants (kinds, countries…), before the limit.
- **`src/boundaries.js`:** places' outlines from the published boundary file: `boundaryOf(osm)` (a GeoJSON Feature, its lists and tags parsed), and `parentsOf(osm)`, `neighboursOf(osm)` and `childrenOf(osm)` (summaries of the places, from its feature), a range request or two each; `BOUNDARIES`, the pointer's address.
- **`src/prefixshards/`:** the index's file format: prefix search in one static file, read with HTTP range requests. See [prefixshards.md](prefixshards.md), and [format.md](format.md) for the file format. It was chat-maps/prefixshards until it moved here.
- **`src/fgb.js`:** a small FlatGeobuf reader for one feature at a time, by byte range.
- **`bin/places.mjs`:** the command line, over the public functions only.
- **`src/index.js`:** the package's one entry point. The website imports it, pinned to a commit in its `package.json`.

## Building

```bash
npm ci
node tools/build-places-osm.mjs --no-upload            # out/places/, out/boundaries/
node tools/build-places-osm.mjs --cache DIR --no-upload
```

- **Machine:** Linux x86-64 or arm64.
- **Disk:** about 55 GB of scratch space.
- **Time:** about 3 minutes plus downloads, on a big machine.
- **Tools:** it downloads the static osmium from [cldellow/osmium-tool](https://github.com/cldellow/osmium-tool), which is several times faster than stock osmium on these files.

## The extract

The build reads `pbfs/chatmaps-areas.osm.pbf` on files.furfle.com, a filtered copy of the planet. To make a new one, from a planet `.osm.pbf`:

```bash
tools/make-extract.sh planet-latest.osm.pbf chatmaps-areas.osm.pbf
```

- **Tool:** it runs [cldellow/tag-filter](https://github.com/cldellow/tag-filter), or the binary `TAG_FILTER` names. The script's header gives the same command for stock osmium.
- **Filter:** `node tools/osm-filters.mjs` prints it. When a pass in the build needs a new tag, add it in `tools/osm-filters.mjs`; the extract's filter picks it up. The extract then needs remaking, and uploading in place of the old one.

`npm test` runs the builders' tests. DuckDB's spatial extension is downloaded on first use.

## Publishing

The **Place index** workflow (run by hand) builds both files on a GitHub arm runner, then publishes them to the chat-maps R2 bucket:

1. **Place index:** the index file goes to `site/places/places-<hash>.bin`, then the pointer `site/places/latest.json` (`{ url, source, timestamp }`). Writing the pointer switches the site. Every place as a table goes to `site/places/places.tsv.gz`, replacing the last build's.
2. **Boundary file:** unless you untick it, `boundaries-<hash>.fgb` and `.idx` go to `site/boundaries/`, then the pointer `boundaries.json`. Builds older than the previous one are deleted.

A local build can publish without the runner: `node tools/publish-boundaries.mjs` uploads the boundary file in parts through the site's upload proxy (`tools/upload.mjs`), then the **Boundary file** workflow joins and publishes them. A local index build without `--no-upload` uploads the index and its pointer the same way.

The bucket's S3 keys are organization secrets.

This history was carried over from chat-maps/website (`tools/`, `js/core/fgb.js`, the workflows and tests).
