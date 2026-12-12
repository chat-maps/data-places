# prefixshards file format (version 1)

How the bytes are laid out, for anyone writing their own reader. For what the
format is for and how to use the library, see [prefixshards.md](prefixshards.md).

The idea: sort the rows by key, cut them into compressed shards, and put a
table of contents at the front. A reader fetches the front once, then answers
each prefix query with one range request.

## Layout

```
header     16 bytes
meta       JSON
contents   table of contents, raw DEFLATE
summaries  blobs, back to back
shards     blobs, back to back
```

The header is `PSHD`, then three little-endian u32s: the version (1), the
meta's length, and the contents' length. Nothing stores offsets: each part
starts where the last one ended, so a blob's offset is the sum of the lengths
before it.

**Meta** is JSON: `k` (the most rows in a summary), some counts, and `meta`,
the application's own data.

**Contents**, once inflated, is a list of unsigned LEB128 numbers and
length-prefixed UTF-8 strings, stored a column at a time:

```
summary blob count, then each one's length
shard count, then each shard's first key, then each one's length
prefix count, then the prefixes, each one's summary blob, and how many rows it covers
```

Key lists are front-coded: for each key, how many UTF-8 bytes it shares with
the previous one, then the rest of its bytes. So `spring` after
`southtoledobendstatepark` is stored as `2` and `ring`.

## Rows and blobs

A row is a line of text. The file doesn't store its key or score: the
application supplies `keyOf(row)` and `scoreOf(row)`, and the builder and
reader must use the same ones. Keys are normalized (below) and sorted by
their UTF-8 bytes.

A blob is raw DEFLATE of text lines: the number of copies (see below), the
number of rows, each row's field count (its tab-separated parts), then the
fields one column at a time. Storing every row's first field together, then
every second field, and so on, compresses better than one line per row. For
example, these rows with no copies:

```
a\t5\tfoo\tbar
b\t3\tbaz
```

are stored as `0`, `2`, `4`, `3`, `a`, `b`, `5`, `3`, `foo`, `baz`, `bar`,
one per line.

## Shards, summaries and copies

**Shards** hold every row in key order, about 64 KB each. A query for `q`
reads the shard where `q` would sort, plus any following shards whose first
key starts with `q`. They sit side by side, so that's one request.

**Summaries** are for prefixes where that would be too much to read (over
256 KB, like `s` or `mu`). A summary holds the best `k` (1,000) rows under the
prefix. Prefixes with identical summaries share one blob.

**Copies.** A query also finds rows whose key is a prefix of it:
`jasperalberta` finds `jasper`. That row might sit in an earlier shard than
the one the query reads. So each shard starts with copies of the earlier rows
whose key starts its first key, and each summary with copies of the rows
whose key starts its prefix. The builder cuts shards where few copies are
needed. To list every row once, skip each blob's copies.

## Lookup

1. Normalize the query.
2. If it has a summary, read that blob. Otherwise read its shards; use the
   first shard's copies and skip the others'.
3. Keep rows whose key starts with the query, or that the query starts with.
4. Sort by score (highest first), then by key, then by data.

A summary's answer is incomplete when the prefix has more than `k` rows.

## Keys

Keys and queries are normalized the same way. Decompose (NFKD), lowercase,
drop accents, fold a few letters that don't decompose (`ł→l`, `ø→o`,
`ß→ss`, `æ→ae`, …), then drop anything that isn't a letter or digit. So
`St. Albert` becomes `stalbert` and `Łódź` becomes `lodz`. The full list is in
`src/prefixshards/normalize.js`. The rules are part of the format: changing
them means a new version.

## The place index

`site/places/places-<hash>.bin` is a prefixshards file whose rows are place
lines (see the [README](../README.md#the-place-index)). `meta.meta.format`
names the line format (currently `places-1`). Read it with
`openPlaces(url)`, which supplies the right `keyOf` and `scoreOf` and checks
the format.
