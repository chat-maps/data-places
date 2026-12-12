# data-places

[Chat Maps](https://www.furfle.com)' place index (search as you type) and boundary file (places' outlines), both built from OpenStreetMap in one pass. Also the readers for their formats, which [chat-maps/website](https://github.com/chat-maps/website) depends on so that the app and the builder agree on them.

## Use

```js
import { searchPlaces, boundaryOf, parentsOf, neighboursOf } from "data-places";

const places = await searchPlaces("waterl", { near: [-80.5, 43.5] });
// [{ osm: "r2062154", name: "Waterloo", kind: "city", context: "Ontario, Canada", bbox: [w, s, e, n], ... }, ...]
const outline = await boundaryOf(places[0].osm); // a GeoJSON Feature, or null for a place known only as a point
await neighboursOf("r2062153"); // Kitchener's: [{ osm: "r2062152", name: "Cambridge", kind, bbox, centre }, ...]
```

`boundaryOf` also takes a Wikidata item, `boundaryOf("Q200166")`, and so do the three below. Where OSM draws one item more than once (a city and the district around it, a park that's also a protected area), it gives the one `searchPlaces` gives for that item, and lists the others in `properties.alternatives` (`[{ osm, kind, admin_level }]`). Knowing upfront which you want, say so with `pick`, and only that one is read:

```js
await boundaryOf("Q123", { pick: (cands) => cands.find((c) => c.kind === "county") }); // null if none is
```

`parentsOf`, `childrenOf` and `neighboursOf` read only the place's own feature: each related place comes as a summary (`osm`, `name`, `kind`, `bbox`, and `centre`, the point furthest inside it, for a label). Ask `boundaryOf(summary.osm)` for its outline.

Types for editors and TypeScript come with it (`types/`, made from the code's comments by `npm run types`; a test fails if they're out of date): `Place`, `BoundaryFeature`, `BoundaryOptions`, `Candidate`, `PlaceSummary` and the rest, as `import type { BoundaryFeature } from "data-places"`.

### Command line

```bash
npx github:chat-maps/data-places search "waterl" --near -80.5,43.5
npx github:chat-maps/data-places boundary Q200166 > kitchener.geojson
npx github:chat-maps/data-places boundary r2062153,Q90 > places.geojsonl   # several (or as separate arguments)
npx github:chat-maps/data-places boundary Q31487 --kind district         # an item drawn more than once: the one of that kind
npx github:chat-maps/data-places neighbours r2062153                     # also parents, children
```

Output is one JSON object a line, for every command: a place, a summary, or an outline (a GeoJSON Feature: newline-delimited GeoJSON, which GDAL and QGIS read). For one GeoJSON file, `places boundary r1,r2 | jq -s '{type: "FeatureCollection", features: .}' > places.geojson`. An id not found is reported on stderr and exits 1, the others still printed. Which files make up the current data (the two pointers) is kept a day in `~/.cache/places` (or `$XDG_CACHE_HOME/places`), so a run skips those requests; delete the folder to start afresh. `--stats` reports on stderr how many requests a run made and how much it read. `--places` and `--boundaries` point it at other copies of the files. `places --help` lists everything.

The package exports `searchPlaces`, `boundaryOf`, `parentsOf`, `neighboursOf`, `childrenOf`, `normalize` (how a query and a name are compared), `KINDS`, `REGION_ABBR`, and the data's addresses `PLACES` and `BOUNDARIES`. Everything else is internal.

## What's here

- **`tools/build-places-osm.mjs`:** the build. It reads the filtered planet extract, writes the place index (`tools/place-index.mjs`, `tools/place-names.mjs`) and the boundary file (`tools/boundaries.mjs`, `tools/place-parts.mjs`, `tools/osm-relations.mjs`), and uses DuckDB as its working database. Its header says what counts as a place.
- **`tools/relayout-place-index.mjs`:** rebuilds the published index from its own lines with the current settings. Use it for a layout or meta change that needs no OSM build. It can't change the line format itself.
- **`src/places.js`:** the index's line format (`KINDS`, `normalize`, `placeKey`, `placeScore`, `parsePlace`), its id `PLACE_FORMAT`, `openPlaces` to read an index file, and `PLACES`, the pointer's address.
- **`src/search.js`:** `searchPlaces(query, { limit, near, within, adjust, filter })`, search as you type over the published index: names matched by their start, narrowed by words of context ("waterloo ontario", "victoria bc"), ranked by QRank and population, whole names typed, and nearness. `adjust` lets an application add its own ranking, and `filter` keep only the places it wants (kinds, countries…), before the limit.
- **`src/boundaries.js`:** places' outlines from the published boundary file: `boundaryOf(osm)` (a GeoJSON Feature, its lists and tags parsed), and `parentsOf(osm)`, `neighboursOf(osm)` and `childrenOf(osm)` (summaries of the places, from its feature), a range request or two each; `BOUNDARIES`, the pointer's address.
- **`src/prefixshards/`:** the index's file format: prefix search in one static file, read with HTTP range requests. See [docs/prefixshards.md](docs/prefixshards.md), and [docs/format.md](docs/format.md) for the file format. It was chat-maps/prefixshards until it moved here.
- **`src/fgb.js`:** a small FlatGeobuf reader for one feature at a time, by byte range.
- **`bin/places.mjs`:** the command line (above), over the public functions only.
- **`src/index.js`:** the package's one entry point (above). The website imports it, pinned to a commit in its `package.json`.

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

`npm test` runs the builders' tests. DuckDB's spatial extension is downloaded on first use.

## Publishing

The **Place index** workflow (run by hand) builds both files on a GitHub arm runner, then publishes them to the chat-maps R2 bucket:

1. **Place index:** the index file goes to `site/places/places-<hash>.bin`, then the pointer `site/places/latest.json` (`{ url, source, timestamp }`). Writing the pointer switches the site. Every place as a table goes to `site/places/places.tsv.gz`, replacing the last build's.
2. **Boundary file:** unless you untick it, `boundaries-<hash>.fgb` and `.idx` go to `site/boundaries/`, then the pointer `boundaries.json`. Builds older than the previous one are deleted.

A local build can publish without the runner: `node tools/publish-boundaries.mjs` uploads the boundary file in parts through the site's upload proxy (`tools/upload.mjs`), then the **Boundary file** workflow joins and publishes them. A local index build without `--no-upload` uploads the index and its pointer the same way.

The bucket's S3 keys are organization secrets.

## The place index

The index is one [prefixshards](docs/prefixshards.md) file. Each place is a line, keyed by its normalised name, with tab-separated columns. Empty columns at the end are left off. New columns are only ever added at the end, so readers should ignore columns they don't know.

| Column | From |
|---|---|
| `osm` | OSM: `r123` for a relation, `w789` for a park, ski area or campus drawn as one way, `n456` for a city or town OSM has only as a point |
| `name` | OSM: `name:en`, else `name` |
| `kind` | derived: an index into `KINDS`, from `boundary`, `admin_level` and `place`, from the boundary's place node, or from the destination's tags |
| `context` | derived: the town (for parks, destinations and parts of places), then the region and country, found by which boundaries contain it |
| `w,s,width,height` | derived: the bounding box, its west and south edges then its width and height, in degrees to 3 decimals (approximate for point-only places) |
| `qrankBucket` | derived from [Wikidata QRank](https://qrank.toolforge.org) (CC0): ⌊10·log₁₀ QRank⌋, 0 for none |
| `populationBucket` | derived from OSM `population`: ⌊10·log₁₀ population⌋, 0 for none |
| `wikidata` | OSM `wikidata` (`Q1726`), else its place node's; empty when it has none |
| `display` | the name to show when it isn't the line's own: on a line under a place's local name, its English name. Empty on other lines |

Neither the key nor the line's score is stored: both are worked out from the line (`placeKey` and `placeScore` in `src/places.js`). The score is 100 × (5·`qrankBucket` + `populationBucket`), plus 0–99 for the box's size (10·log₁₀ of its area in square degrees, + 60), which breaks ties in favour of bigger places. Open an index with `openPlaces(url)`, which supplies both.

The file's meta (prefixshards' `index.meta`) is:

| Field | |
|---|---|
| `format` | the line format, `PLACE_FORMAT` (`places-1`). It changes with any change to the columns, `placeKey` or `placeScore`, and `openPlaces` refuses any other. A test pins the format so a change can't slip by |
| `source`, `timestamp` | where the data is from (`osm`) and the OSM data's date, as in the pointer |
| `lines` | index lines before short names, local-name lines included |
| `places` | distinct places (ids) |
| `built`, `commit` | when it was built, and the data-places commit it was built from (on the workflow; `null` locally) |

Each place has one line per key: of its names that normalise the same ("Kraków", "Krakow"), only its main one. And each Wikidata item is one place: where OSM draws a place twice (Kraków the city and the district around it, a town and its municipality), the index keeps a town over a municipality or region, over a park or university, over a part of a place; then a relation, then the biggest. The other's names become the kept place's other names. The boundary file keeps both.

Keys are compared normalised: decomposed and lowercased, accents dropped, and letters that are letters of their own folded (ł→l, ø→o, ß→ss, ı→i, đ→d, æ→ae…), so "wroclaw" finds Wrocław.

Some places get extra lines under other names:
- **Local names:** a place whose `name` differs from its `name:en` is also listed under `name`, with `display` set to the English name. "munchen" finds München, shown as "Munich (München)". Only English and local names are indexed.
- **Destinations** (ski areas, universities, parks, protected areas): under their `alt_name`, `short_name` and `official_name`.
- **Short names:** places known by a shorter name ("Municipality of Jasper" as "Jasper").

### Ids

Places and boundaries share one id style: the OSM type's first letter and its id. `r123` is a relation, `w456` a way and `n789` a node.

### Every place as a table

`site/places/places.tsv.gz` has one row per place, with no other names, sorted by id. It's tab-separated with a header row: `osm`, `wikidata`, `name` (OSM's `name`), `name_en`, `kind`, `town`, `region`, `country`, `population`, `qrank`, `w`, `s`, `e`, `n`.

## The boundary file

The file is the polygons of the places in the index that have one, plus parts of places (districts, wards, neighbourhoods). It's published as three files:

- **`boundaries.json`, the pointer:** names the current build's files, lists the id index's pages, and holds the `.fgb`'s header (`header`, base64), so a lookup needn't fetch it.
- **`boundaries-<hash>.fgb`:** a FlatGeobuf with a spatial index. Polygons are simplified to about 10 m.
- **`boundaries-<hash>.idx`:** a line per feature, `<osm>\t<offset>\t<length>`, and one per feature with a Wikidata item, `<Q…>\t<offset>\t<length>\t<osm>\t<kind>\t<admin_level>` (an item's lines together, best first, never split across pages); sorted by id and cut into 16 KB pages. Finding one outline is one read of a page plus one of the feature.

Each feature has:

| Property | From |
|---|---|
| `osm`, `name`, `name_en`, `admin_level`, `wikidata`, `population` | OSM tags |
| `tags` | OSM: every tag, as a JSON object |
| `kind` | derived, as in the index |
| `qrank` | Wikidata QRank |
| `centre_lon`, `centre_lat` | derived: the centre of the biggest circle inside it |
| `label_lon`, `label_lat` | OSM: its label node, else its admin centre; none without one |
| `parents` | derived: the places around it, nearest first, each a row `[osm, name, kind, w, s, e, n, lon, lat]` (its box and centre, to 4 decimals; as are children and neighbours), which the library gives as `{osm, name, kind, bbox, centre}` |
| `children` | derived: the places whose nearest parent it is |
| `neighbours` | derived: places of its admin level (or parts of its set) that share a stretch of border with it |
| `sets` | derived, towns only: their parts by set (an admin level, or `place`), with the kind, count, share of the town covered, and ids |

The geometry is OSM's. Relations whose rings don't close or cross are drawn from their ways, with the gaps closed (`tools/osm-relations.mjs`).

## Licence

- **Code:** MIT (see [LICENSE](LICENSE)).
- **Data:** the place index and boundary file are ODbL, © OpenStreetMap contributors. Rankings use Wikidata QRank (CC0).

This history was carried over from chat-maps/website (`tools/`, `js/core/fgb.js`, the workflows and tests).
