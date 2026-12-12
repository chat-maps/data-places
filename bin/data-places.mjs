#!/usr/bin/env node
// The command line: the package's functions, printing JSON (GeoJSON for
// outlines). `data-places --help` for how.

import { parseArgs } from "node:util";
import { searchPlaces, boundaryOf, parentsOf, childrenOf, neighboursOf, PLACES, BOUNDARIES } from "../src/index.js";

const HELP = `Places and their outlines, from OpenStreetMap (ODbL, © OpenStreetMap contributors).

Usage:
  data-places search <query> [--near LON,LAT] [--limit N]
      Places whose name starts with the query, best first.
  data-places boundary <id>... [--kind KIND]
      Outlines as GeoJSON: a Feature for one id, a FeatureCollection for
      several. An id is an OSM id (r2062153) or a Wikidata item (Q200166);
      "-" reads ids from stdin, one a line. With --kind, a Wikidata item
      drawn more than once gives its outline of that kind, if it has one.
  data-places parents <id>      The places around it, nearest first.
  data-places children <id>     The places whose nearest parent it is.
  data-places neighbours <id>   The places next to it.
      Each { osm, name, kind, bbox, centre }.

Options:
  --places URL        the place index's pointer (default ${PLACES})
  --boundaries URL    where the boundary file is (default ${BOUNDARIES})
  -h, --help

Exits 1 when an id isn't found (the others are still printed), 2 on bad usage.`;

const usage = (msg) => {
  process.stderr.write(`data-places: ${msg}\n\n${HELP}\n`);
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

// Lists indented, to read; outlines on one line (indented, every point would be).
const print = (v, indent = 2) => process.stdout.write(JSON.stringify(v, null, indent) + "\n");
const bopts = { base: o.boundaries ?? BOUNDARIES };
let missing = 0;
const notFound = (id) => {
  missing++;
  process.stderr.write(`data-places: ${id}: not found\n`);
};

if (command === "search") {
  if (!args.length) usage("search: give a query");
  const near = o.near?.split(",").map(Number);
  if (near && (near.length !== 2 || near.some(Number.isNaN))) usage("--near: LON,LAT");
  const limit = o.limit === undefined ? 8 : Number(o.limit);
  if (!(limit > 0)) usage("--limit: a number");
  print(await searchPlaces(args.join(" "), { near, limit, index: o.places ?? PLACES }));
} else if (command === "boundary") {
  let ids = args;
  if (ids.includes("-")) {
    let input = "";
    for await (const chunk of process.stdin) input += chunk;
    ids = ids.flatMap((id) => (id === "-" ? input.split(/\s+/).filter(Boolean) : [id]));
  }
  if (!ids.length) usage("boundary: give an id");
  const pick = o.kind ? (cands) => cands.find((c) => c.kind === o.kind) : undefined;
  const found = [];
  for (const id of ids) {
    const f = await boundaryOf(id, { ...bopts, pick });
    if (f) found.push(f);
    else notFound(id);
  }
  if (ids.length === 1) {
    if (found.length) print(found[0], 0);
  } else print({ type: "FeatureCollection", features: found }, 0);
} else if (["parents", "children", "neighbours"].includes(command)) {
  if (args.length !== 1) usage(`${command}: give one id`);
  const list = await { parents: parentsOf, children: childrenOf, neighbours: neighboursOf }[command](args[0], bopts);
  if (list) print(list);
  else notFound(args[0]);
} else {
  usage(`no command ${command}`);
}
process.exitCode = missing ? 1 : 0;
