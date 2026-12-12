#!/usr/bin/env node
// The command line: the package's functions, printing JSON (GeoJSON for
// outlines). `places --help` for how.

import { parseArgs } from "node:util";
import { searchPlaces, boundaryOf, parentsOf, childrenOf, neighboursOf, PLACES, BOUNDARIES } from "../src/index.js";
import { pointerCache, cacheDir } from "./pointer-cache.mjs";

const HELP = `Places and their outlines, from OpenStreetMap (ODbL, © OpenStreetMap contributors).

Usage:
  places search <query> [--near LON,LAT] [--limit N]
      Places whose name starts with the query, best first.
  places boundary <id>... [--kind KIND]
      Outlines, a GeoJSON Feature each, in the order given; ids as
      arguments or comma-separated (r1,Q2). An id is an OSM id (r2062153)
      or a Wikidata item (Q200166).
      With --kind, a Wikidata item drawn more than once gives its outline
      of that kind, if it has one.
  places parents <id>      The places around it, nearest first.
  places children <id>     The places whose nearest parent it is.
  places neighbours <id>   The places next to it.
      Each { osm, name, kind, bbox, centre }.

Options:
  --places URL        the place index's pointer (default ${PLACES})
  --boundaries URL    where the boundary file is (default ${BOUNDARIES})
  --stats             afterwards, on stderr: the requests made and KB read
  -h, --help

Which files make up the current data is kept a day in ${cacheDir()};
delete it to start afresh.

Prints one JSON object a line. For one GeoJSON file of outlines:
  places boundary r1,r2 | jq -s '{type: "FeatureCollection", features: .}' > places.geojson

Exits 1 when an id isn't found (the others are still printed), 2 on bad usage.`;

const usage = (msg) => {
  process.stderr.write(`places: ${msg}\n\n${HELP}\n`);
  process.exit(2);
};

let parsed;
try {
  parsed = parseArgs({
    allowPositionals: true,
    options: {
      near: { type: "string" },
      limit: { type: "string" },
      kind: { type: "string" },
      places: { type: "string" },
      boundaries: { type: "string" },
      stats: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
  });
} catch (err) {
  usage(err.message);
}
const { values: o, positionals: [command, ...args] } = parsed;
if (o.help || !command) {
  process.stdout.write(HELP + "\n");
  process.exit(command || o.help ? 0 : 2);
}

// One JSON object a line, whatever the command: a place, a summary, an
// outline (newline-delimited GeoJSON, for a boundary).
const print = (v) => process.stdout.write(JSON.stringify(v) + "\n");
// Output read no further (| head): stop, quietly, as other commands do.
process.stdout.on("error", (err) => {
  if (err.code === "EPIPE") process.exit(0);
  throw err;
});
// The network's requests, and what came of them, for --stats: bytes as read
// (after any decompression; byte ranges, most of it, aren't compressed).
const stats = { requests: 0, bytes: 0, kept: 0, counting: [] };
const counted = async (url, init) => {
  stats.requests++;
  const res = await globalThis.fetch(url, init);
  stats.counting.push(res.clone().arrayBuffer().then((b) => (stats.bytes += b.byteLength), () => {}));
  return res;
};
const fetch = pointerCache({ fetch: counted, onKept: () => stats.kept++ });
const bopts = { base: o.boundaries ?? BOUNDARIES, fetch };
let missing = 0;
const notFound = (id) => {
  missing++;
  process.stderr.write(`places: ${id}: not found\n`);
};

if (command === "search") {
  if (!args.length) usage("search: give a query");
  const near = o.near?.split(",").map(Number);
  if (near && (near.length !== 2 || near.some(Number.isNaN))) usage("--near: LON,LAT");
  const limit = o.limit === undefined ? 8 : Number(o.limit);
  if (!(limit > 0)) usage("--limit: a number");
  for (const p of await searchPlaces(args.join(" "), { near, limit, index: o.places ?? PLACES, fetch })) print(p);
} else if (command === "boundary") {
  // Each an argument, or several to one, by commas: r1 r2, or r1,r2.
  const ids = args.flatMap((a) => a.split(",")).map((id) => id.trim()).filter(Boolean);
  if (!ids.length) usage("boundary: give an id");
  const pick = o.kind ? (cands) => cands.find((c) => c.kind === o.kind) : undefined;
  // A few at a time, each printed as soon as it and those before it are in.
  const got = new Array(ids.length);
  let next = 0, shown = 0;
  const flush = () => {
    for (; shown < ids.length && got[shown] !== undefined; shown++) {
      if (got[shown]) print(got[shown]);
      else notFound(ids[shown]);
    }
  };
  const worker = async () => {
    while (next < ids.length) {
      const i = next++;
      got[i] = (await boundaryOf(ids[i], { ...bopts, pick })) ?? null;
      flush();
    }
  };
  await Promise.all(Array.from({ length: Math.min(8, ids.length) }, worker));
} else if (["parents", "children", "neighbours"].includes(command)) {
  if (args.length !== 1) usage(`${command}: give one id`);
  const list = await { parents: parentsOf, children: childrenOf, neighbours: neighboursOf }[command](args[0], bopts);
  if (list) for (const p of list) print(p);
  else notFound(args[0]);
} else {
  usage(`no command ${command}`);
}
if (o.stats) {
  await Promise.all(stats.counting);
  const kb = (stats.bytes / 1024).toFixed(1);
  const kept = stats.kept ? `; ${stats.kept} pointer${stats.kept > 1 ? "s" : ""} from the cache` : "";
  process.stderr.write(`places: ${stats.requests} request${stats.requests === 1 ? "" : "s"}, ${kb} KB${kept}\n`);
}
process.exitCode = missing ? 1 : 0;
