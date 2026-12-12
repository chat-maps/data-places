# prefixshards

The place index's file format, in `src/prefixshards/`.

Search-as-you-type over hundreds of thousands of names, from one static file
on any host that serves HTTP range requests (S3, R2, GCS, most CDNs). No
server code, no index service.

The file is rows sorted by key, cut into shards of about 64 KB compressed,
one after another. A table of contents at the start lists each shard's first
key. Opening the file reads it (the first 96 KB, one request); after that,
every search is at most one request:

- a prefix whose rows would take more than 256 KB (in the place index that's
  "s", "sa", "san", "mu"…) reads its **summary** instead: its best 1,000
  rows, about 30 KB. The answer is marked incomplete.
- any other prefix reads every row under it, from the shards that hold its
  range of keys, next to each other in the file: one request, at most
  256 KB. The answer is complete, so
  the caller can rank it however it likes (by distance, say), and every
  longer query is answered from it with no request.

Rows whose key the query runs past ("jasper alberta" finds "Jasper") come
with whatever the query reads. Most are in its shard already; a shard also
starts with copies of the rows from earlier shards whose key starts its
first key (shards are cut where there are fewest of those), and a summary
with copies of the rows whose key its prefix starts with, the prefix itself
included. So every lookup is its own read, filtered: nothing is kept from
opening but the table of contents.

A row is a line of text. Its key and score are worked out from it by two
functions you give both the builder and the reader, so the file stores
neither. Each shard and summary stores its rows by column (each
tab-separated column of every row, then the next), which compresses better
than a row per line.

The defaults favour few requests over few bytes, for hosts that bill by the
request (S3, R2). For Chat Maps' place index, 1.17 million rows:

| | File | Opening | Typing a place name, a letter at a time | Looking up a whole name |
|---|---|---|---|---|
| Format 1: rows by line, 32 KB shards, summaries over 64 KB, 16 KB of exact rows | 55.3 MB | 2 requests | 3.75 requests, 73 KB | 2.45 requests |
| Format 2, with these defaults | 34.8 MB | 1 request | 1.7 requests, 158 KB | 1 request |

(The format 2 file also stores places' boxes as corner, width and height, and
leaves out scores worked out from the data, with `scoreOf`.) It has 539
shards, 63 summaries (a chain of prefixes with the same best rows, like
"munic", "munici", "municip", shares one) and 24 KB of contents and exact
rows. The largest read is 244 KB. Format 3 swaps the exact rows for copies
in the blobs (above): built from the same rows, 1,335 copies, 19 KB more in
all, 5 KB of contents, and the same requests. Format 4 sorts and front-codes
keys by UTF-8 bytes rather than JavaScript's UTF-16, and drops the stored
keys and scores, which the place index already left out. For smaller reads, at the cost of more requests,
build with smaller `shardBytes` and `summaryBytes`.

## Install

It's part of [data-places](../README.md):

```js
import { open } from "data-places/prefixshards";
import { build } from "data-places/prefixshards/build";
```

No dependencies. Reading works in browsers and Node 18+; building needs Node (`node:zlib`).

## Use

Build the file in Node:

```js
import { writeFileSync } from "node:fs";
import { build } from "data-places/prefixshards/build";

// Each row: name, region, population.
const keyOf = (row) => row.split("\t")[0];
const scoreOf = (row) => Number(row.split("\t")[2]);

const bytes = build([
  "Kitchener\tOntario, Canada\t256885",
  "Waterloo\tOntario, Canada\t121436",
  // ...
], { keyOf, scoreOf });
writeFileSync("places-v1.bin", bytes);
```

Read it in a browser (or Node 18+):

```js
import { open } from "data-places/prefixshards";

const index = await open("https://example.com/places-v1.bin", { keyOf, scoreOf });
const { records, complete } = await index.lookup("kitch");
records[0].text; // "Kitchener\tOntario, Canada\t256885"
```

Keys are compared normalized: decomposed, lowercased, accents dropped,
letters that are letters of their own folded (ł→l, ø→o, ß→ss, ı→i, æ→ae…),
and anything but letters and digits dropped ("St. Albert" → "stalbert",
"Łódź" → "lodz"). A row whose key
has no letters or digits left would match every query, so it's left out
(`index.info.dropped` counts them). A score is a non-negative integer,
higher first. A row is text without line breaks.

`keyOf` and `scoreOf` are required, and `open` must get the same ones
`build` did: the file can't check. Other options to `build`: `shardBytes`
(65536), `summaryBytes` (262144), `k` (1000), and `meta` (JSON returned as
`index.meta`). Other options to `open`: `fetch`, and `initialBytes`
(98304), the first read, which should cover the contents (if it doesn't,
opening takes a second request).

The reader reads only files of its own format (4); rebuild older files. The key normalization is part of the format.

Give each build its own URL: shards from two builds don't fit together.

## History

It was its own repository, [chat-maps/prefixshards](https://github.com/chat-maps/prefixshards), until it moved here; its history is there. Before that, it was in chat-maps/website, `packages/prefixshards`.
