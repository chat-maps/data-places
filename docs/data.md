# The data files

> [!CAUTION]
> Warning: this file was authored by Claude and not yet reviewed by a human. It's likely accurate, but painful to read.

## The place index

The index is one [prefixshards](prefixshards.md) file. Each place is a line, keyed by its normalised name, with tab-separated columns. Empty columns at the end are left off. New columns are only ever added at the end, so readers should ignore columns they don't know.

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
- **Park names:** parks and protected areas whose name starts with a designation, such as "Parc national des Cévennes" or "Riserva naturale …", are also listed under the rest of the name ("Cévennes"). They are shown by their full name.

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
