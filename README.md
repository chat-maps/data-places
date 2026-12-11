# data-places

[Chat Maps](https://www.furfle.com)' place index (search as you type) and boundary file (places' outlines), both built from OpenStreetMap in one pass. Also the readers for their formats, which [chat-maps/website](https://github.com/chat-maps/website) depends on so that the app and the builder agree on them.

## What's here

- **`tools/build-places-osm.mjs`:** the build. It reads the filtered planet extract, writes the place index (`tools/place-index.mjs`, `tools/place-names.mjs`) and the boundary file (`tools/boundaries.mjs`, `tools/place-parts.mjs`, `tools/osm-relations.mjs`), and uses DuckDB as its working database. Its header says what counts as a place.
- **`tools/relayout-place-index.mjs`:** rebuilds the published index from its own rows with the current settings. Use it for a layout change that needs no OSM build.
- **`src/places.js`:** the index's line format: `KINDS`, `normalize`, `placeKey`, `parsePlace`, and `PLACES`, the pointer's address.
- **`src/fgb.js`:** a small FlatGeobuf reader for one feature at a time, by byte range.
- **Package exports:** website imports `data-places/places`, `data-places/fgb` and, in its tests, `data-places/boundary-index`. It pins this repo to a commit in its `package.json`.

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

1. **Place index:** the index file goes to `site/places/places-<hash>.bin` and every place as a table to `places-<hash>.tsv.gz`, then the pointer `site/places/latest.json` (`{ url, tsv, source, timestamp }`). Writing the pointer switches the site.
2. **Boundary file:** unless you untick it, `boundaries-<hash>.fgb`, `.parquet` and `.idx` go to `site/boundaries/`, then the pointer `boundaries.json`. Builds older than the previous one are deleted.

Pointers name their files relative to themselves (`places-<hash>.bin`, not a full URL), so a copy of the folder works anywhere. Resolve them with `new URL(name, pointerUrl)`.

A local build can publish without the runner: `node tools/publish-boundaries.mjs` uploads the boundary file in parts through the site's upload proxy (`tools/upload.mjs`), then the **Boundary file** workflow joins and publishes them. A local index build without `--no-upload` uploads the index and its pointer the same way.

The bucket's S3 keys are organization secrets.

## The place index

The index is one [prefixshards](https://github.com/chat-maps/prefixshards) file. Each place is a line, keyed by its normalised name, with tab-separated columns. Empty columns at the end are left off. New columns are only ever added at the end, so readers should ignore columns they don't know.

| Column | From |
|---|---|
| `osm` | OSM: `r123` for a relation, `w789` for a park, ski area or campus drawn as one way, `n456` for a city or town OSM has only as a point |
| `name` | OSM: `name:en`, else `name` |
| `kind` | derived: an index into `KINDS`, from `boundary`, `admin_level` and `place`, from the boundary's place node, or from the destination's tags |
| `context` | derived: the town (for parks, destinations and parts of places), then the region and country, found by which boundaries contain it |
| `w,s,e,n` | derived: the bounding box, to 3 decimals (approximate for point-only places) |
| `qrankBucket` | derived from [Wikidata QRank](https://qrank.toolforge.org) (CC0): ⌊3·log₁₀ QRank⌋ |
| `populationBucket` | derived from OSM `population`: ⌊2·log₁₀ population⌋ |
| `wikidata` | OSM `wikidata` (`Q1726`), else its place node's; empty when it has none |
| `display` | the name to show when it isn't the line's own: on a line under a place's local name, its English name. Empty on other lines |

Some places get extra lines under other names:
- **Local names:** a place whose `name` differs from its `name:en` is also listed under `name`, with `display` set to the English name. "munchen" finds München, shown as "Munich (München)". Only English and local names are indexed.
- **Destinations** (ski areas, universities, parks, protected areas): under their `alt_name`, `short_name` and `official_name`.
- **Short names:** places known by a shorter name ("Municipality of Jasper" as "Jasper").

### Ids

Places and boundaries share one id style: the OSM type's first letter and its id. `r123` is a relation, `w456` a way and `n789` a node.

### Every place as a table

`places-<hash>.tsv.gz` has one row per place, with no other names, sorted by id. It's tab-separated with a header row: `osm`, `wikidata`, `name` (OSM's `name`), `name_en`, `kind`, `town`, `region`, `country`, `population`, `qrank`, `w`, `s`, `e`, `n`.

## The boundary file

The file is the polygons of the places in the index that have one, plus parts of places (districts, wards, neighbourhoods). It's published as four files:

- **`boundaries.json`, the pointer:** names the current build's files and lists the id index's pages.
- **`boundaries-<hash>.fgb`:** a FlatGeobuf with a spatial index. Polygons are simplified to about 10 m.
- **`boundaries-<hash>.parquet`:** the same features as GeoParquet, sorted by Wikidata item, then id, in row groups of 10,000. DuckDB, Python or R can query it over HTTP and read only the row groups a lookup needs, for example `SELECT * FROM 'https://…/boundaries-<hash>.parquet' WHERE wikidata IN ('Q64', 'Q1726')`.
- **`boundaries-<hash>.idx`:** a line per feature, `<osm>\t<offset>\t<length>`, sorted by id and cut into 16 KB pages. Finding one outline is one read of a page plus one of the feature.

Each feature has:

| Property | From |
|---|---|
| `osm`, `name`, `name_en`, `admin_level`, `wikidata`, `population` | OSM tags |
| `tags` | OSM: every tag, as a JSON object |
| `kind` | derived, as in the index |
| `qrank` | Wikidata QRank |
| `parents` | derived: the places around it, nearest first |
| `children` | derived: the places whose nearest parent it is |
| `neighbours` | derived: places of its admin level (or parts of its set) that share a stretch of border with it |
| `sets` | derived, towns only: their parts by set (an admin level, or `place`), with the kind, count, share of the town covered, and ids |

The geometry is OSM's. Relations whose rings don't close or cross are drawn from their ways, with the gaps closed (`tools/osm-relations.mjs`).

## Licence

- **Code:** MIT (see [LICENSE](LICENSE)).
- **Data:** the place index and boundary file are ODbL, © OpenStreetMap contributors. Rankings use Wikidata QRank (CC0).

This history was carried over from chat-maps/website (`tools/`, `js/core/fgb.js`, the workflows and tests).
