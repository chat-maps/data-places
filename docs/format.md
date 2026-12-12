# prefixshards file format, version 3

This document specifies the on-disk format read by `src/prefixshards/index.js` and written by `src/prefixshards/build.js`. For what the format is for and how to use the library, see [prefixshards.md](prefixshards.md).

A prefixshards file is a sorted set of text rows, each with a key and a score. Its rows are split into compressed blobs and can be queried by key prefix using HTTP range requests. A reader fetches the start of the file once. After that, each lookup reads at most one contiguous byte range.

## Conventions

- Integers in the header are unsigned 32-bit little-endian (`u32`).
- Integers in the table of contents are unsigned LEB128 (`uleb`).
- A `bytes` value in the table of contents is a `uleb` length followed by that many bytes.
- Text is UTF-8.
- Compressed sections are raw DEFLATE ([RFC 1951](https://www.rfc-editor.org/rfc/rfc1951)): no zlib or gzip header.
- Keys are compared and sorted as JavaScript strings: by UTF-16 code unit. This differs from UTF-8 byte order for characters outside the Basic Multilingual Plane.
- "Starts with" means a prefix relation on these strings. Every string starts with itself.

## Layout

| Section | Length | Encoding |
|---|---|---|
| Header | 16 bytes | fixed |
| Meta | `metaLength` | UTF-8 JSON |
| Table of contents | `contentsLength` | raw DEFLATE |
| Summaries | sum of summary lengths | blobs, back to back |
| Shards | sum of shard lengths | blobs, back to back |

Offsets are not stored. Every section starts where the previous one ends:

```
metaOffset     = 16
contentsOffset = 16 + metaLength
summaryOffset  = contentsOffset + contentsLength   // first summary blob
shardOffset    = summaryOffset + Σ summary lengths
```

Blob *i* within the summaries or the shards starts at that section's offset plus the lengths of blobs 0 to *i*−1.

## Header

| Offset | Type | Field | Value |
|---|---|---|---|
| 0 | 4 bytes | magic | `PSHD` (`50 53 48 44`) |
| 4 | u32 | version | `3` |
| 8 | u32 | metaLength | length of the meta section |
| 12 | u32 | contentsLength | length of the compressed table of contents |

Example:

```
000000 50 53 48 44 03 00 00 00 75 01 00 00 ae 14 00 00  >PSHD....u.......<
```

Here the version is 3, meta is 373 bytes and the table of contents 5,294 bytes.

A reader must reject a file whose magic is not `PSHD` or whose version is not `3`.

## Meta

A JSON object:

| Field | Type | Description |
|---|---|---|
| `normalization` | string | Identifier of the key normalization (see [Keys](#keys)). Currently `nfkd-lower-nomarks-fold-alnum-2`. A reader must reject a file whose value differs from its own. |
| `records` | number | Number of rows. |
| `dropped` | number | Rows the builder discarded because their key normalized to the empty string. |
| `shards` | number | Number of shards. |
| `summaries` | number | Number of summary blobs. |
| `copies` | number | Number of copied rows across all blobs (see [Copies](#copies)). |
| `k` | number | Maximum number of rows in a summary. |
| `summaryBytes` | number | Size threshold used to decide which prefixes get a summary. |
| `keyOf` | boolean | If true, keys may be omitted from rows and must be derived from the row's data. |
| `scoreOf` | boolean | If true, scores may be omitted from rows and must be derived from the row's data. |
| `meta` | any | Application data, stored as given by the builder. |

Only `normalization`, `keyOf`, `scoreOf` and `k` affect reading. The counts duplicate information in the table of contents.

## Table of contents

After inflating, the table of contents is a sequence of `uleb` and `bytes` values, in this order:

```
uleb   summaryBlobCount
uleb   summaryBlobLength × summaryBlobCount

uleb   shardCount
keys   shardFirstKey     × shardCount           // key column, see below
uleb   shardLength       × shardCount

uleb   prefixCount
keys   prefix            × prefixCount          // key column, sorted
uleb   prefixBlob        × prefixCount          // index into the summary blobs
uleb   prefixRows        × prefixCount          // rows whose key is longer than the prefix and starts with it
```

The values are stored column by column: all lengths, then all counts, and so on. They are not stored record by record.

### Key columns

A key column of *n* keys is stored as:

```
uleb   sharedLength × n
bytes  suffix       × n
```

Key *i* is the first `sharedLength[i]` UTF-16 code units of key *i*−1, followed by `suffix[i]` decoded as UTF-8. Key −1 is the empty string. A shared length never ends between the two halves of a surrogate pair.

Example: after `southtoledobendstatepark`, the key `spring` is stored as shared length `2` and suffix `ring`.

## Blobs

Each summary and each shard is a blob. A blob is raw DEFLATE of UTF-8 text made of lines separated by `\n`. The text stores a list of rows column by column, after a count of how many of them are copies:

```
c                         // number of copies: the first c rows (see Copies)
n                         // number of rows, copies included
f₀ … fₙ₋₁                 // number of fields in each row, one line each
field 0 of each row       // one line per row
field 1 of each row       // one line per row with at least 2 fields
…
field j of each row       // one line per row with at least j+1 fields
```

A row's fields are its line split on `\t`. To rebuild row *r*, join its fields with `\t`. A reader must reject a blob whose line count doesn't match its field counts.

Example: three rows

```
a\t5\tfoo\tbar
b\t3\tbaz
c\t\tqux\tquux
```

with no copies are stored as

```
0
3
4
3
4
a
b
c
5
3

foo
baz
qux
bar
quux
```

## Rows

Each row has the form:

```
key \t score \t data
```

- **key** is the normalized key, or empty if the file was built with `keyOf` and `normalize(keyOf(data))` gives the key.
- **score** is a non-negative integer in decimal, or empty if the file was built with `scoreOf` and `scoreOf(data)` gives the score.
- **data** is the application's text, which may contain tabs but no line breaks.

A reader opening a file with `keyOf` or `scoreOf` set must be given the same function the builder used. The format cannot check that it is the same function. Applications should record their own format identifier in `meta` (see [The place index](#the-place-index)).

## Shards

All rows, sorted by key (then in input order), are cut into consecutive runs called shards. The table of contents lists each shard's first key. A shard holds every row from its first key up to, but not including, the next shard's first key. Rows with the same key may span two shards.

The builder targets about `shardBytes` (default 65,536) compressed bytes per shard. Within the last quarter of a shard's rows, it places each cut where the next shard needs the fewest copies ([Copies](#copies)). This is not part of the format: readers make no assumption about where cuts fall.

The shards for a prefix `q` are the range `[a, b]`, where:

- `a` is the last shard whose first key is ≤ `q`, or `0` if there is none;
- `b` is the last shard in the run `a, a+1, …` where each shard after `a` has a first key that starts with `q`.

These shards are adjacent in the file, so one range request reads them all.

## Summaries

A prefix gets a summary when its shard range covers more than one shard and those shards total more than `summaryBytes` (default 262,144) bytes. The builder finds these prefixes by walking down from the empty prefix. It only visits a prefix's children (the prefix plus one more character) when the prefix itself gets a summary.

A summary holds the best `k` rows (default 1,000) whose key starts with the prefix and is longer than it. They are ordered by score (descending), then key, then data. `prefixRows` is the total number of such rows. A lookup through a summary is complete only if `prefixRows ≤ k`.

Prefixes whose summaries would be identical, copies included, share a single summary blob.

## Copies

A lookup must also return rows whose key is a prefix of the query: the query `jasperalberta` returns the row keyed `jasper`. Each blob starts with copies of such rows that it would not otherwise hold, so a lookup needs nothing but the blobs it reads:

1. Shard *i* (*i* > 0) starts with copies of every row in shards before *i* whose key is a prefix of shard *i*'s first key (or equal to it), in key order.
2. A summary for prefix `p` starts with copies of every row whose key is a prefix of `p` (or equal to it), in key order.

Shard 0 has no copies. A shard's copies are also stored as rows of earlier shards; to list every row once, skip each blob's first `c` rows.

## Keys

Keys and queries are normalized the same way:

1. Unicode NFKD decomposition.
2. Lowercase.
3. Remove combining marks (`\p{M}`).
4. Replace `ł→l`, `ø→o`, `đ→d`, `ð→d`, `ħ→h`, `ı→i`, `ŧ→t`, `ß→ss`, `æ→ae`, `œ→oe`, `þ→th`.
5. Remove every character that is not a letter (`\p{L}`) or digit (`\p{N}`).

So `St. Albert` → `stalbert`, `Łódź` → `lodz`, `東京` → `東京`. A row whose key normalizes to the empty string is not stored, since it would match every query.

Any change to these rules requires a new `normalization` identifier.

## Lookup

Given a query string:

1. `q = normalize(query)`.
2. If `q` has a summary:
   - candidates = all rows of the summary blob, copies included;
   - `complete = prefixRows ≤ k`.
3. Otherwise:
   - find the shard range `[a, b]` for `q` and read shards `a` to `b` in one request;
   - candidates = shard `a`'s rows, copies included, and the rows of shards `a+1` to `b` without their copies;
   - `complete = true`.
4. Keep the candidates whose key starts with `q`, or that `q` starts with.
5. Sort by score (descending), then key, then data.

Opening a file reads the header, meta and table of contents, normally with a single request for the first `initialBytes` (default 98,304) bytes. After that, each lookup makes at most one request.

## Compatibility

- `version` changes whenever the layout or encoding changes. Readers support exactly one version.
- `normalization` changes whenever the key rules change.
- Unknown fields in meta must be ignored.
- Each build should be published under its own URL. Byte ranges from two different builds cannot be combined.

## The place index

The place index (`site/places/places-<hash>.bin`) is a prefixshards file:

- Each row's data is a place line, described in the [README](../README.md#the-place-index).
- Rows are built with `keyOf = placeKey` and `scoreOf = placeScore`, so the index stores neither keys nor scores.
- `meta.meta` holds:

| Field | Description |
|---|---|
| `format` | Place line format, `PLACE_FORMAT` (currently `places-2`). `openPlaces` rejects any other value. |
| `source` | Data source: `osm`. |
| `timestamp` | Date of the OpenStreetMap data. |
| `lines` | Number of index lines before short-name lines were added. |
| `places` | Number of distinct place ids. |
| `built` | Build time (ISO 8601). |
| `commit` | The data-places commit that built the file, or `null` for a local build. |

Use `openPlaces(url)` from `src/places.js` to read it. It supplies `placeKey` and `placeScore` and checks `format`.
