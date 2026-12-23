// The Wikidata facts the continents and world regions are built from (tools/continents.mjs),
// as tools/continents.json: run by hand, its output committed, so a build doesn't depend on
// Wikidata's query service, and a change to the facts shows in a diff.
//
//   node tools/continents-wikidata.mjs [places.tsv.gz]
//
// The countries and regions asked about are the place index's (every place as a table,
// site/places/places.tsv.gz, or a local copy): their Wikidata items. For each, its
// continents (P30). For each world region (GROUPS), the countries it has: "part of" (P361)
// or "located in" (P706) it, or it "has part" (P527) or is in the "country" (P17).
// Wikidata's own words, uncorrected: the corrections are tools/continents.mjs's.
import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { CONTINENTS, GROUPS } from "./continents.mjs";

const SPARQL = "https://query.wikidata.org/sparql";
const source = process.argv[2] || "https://files.furfle.com/site/places/places.tsv.gz";
const out = new URL("./continents.json", import.meta.url);

const table = source.startsWith("https:")
  ? gunzipSync(Buffer.from(await (await fetch(source)).arrayBuffer())).toString()
  : gunzipSync(readFileSync(source)).toString();
const [head, ...rows] = table.trim().split("\n").map((l) => l.split("\t"));
const col = Object.fromEntries(head.map((c, i) => [c, i]));
const items = (kind) => [...new Set(rows.filter((r) => r[col.kind] === kind && /^Q\d+$/.test(r[col.wikidata])).map((r) => r[col.wikidata]))].sort();
// (Counties too: Norway's, at admin level 4, are; tools/continents.mjs takes levels 3-4.)
const countries = items("country"), regions = [...new Set([...items("region"), ...items("county")])].sort();

async function ask(query) {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(SPARQL, {
      method: "POST",
      headers: { "User-Agent": "data-places-build/0.1 (https://github.com/chat-maps/data-places)", Accept: "application/sparql-results+json", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ query }),
    });
    if (r.ok) return (await r.json()).results.bindings;
    if (attempt >= 3 || ![429, 500, 502, 503, 504].includes(r.status)) throw new Error(`Wikidata: HTTP ${r.status}`);
    await new Promise((s) => setTimeout(s, 5000 * (attempt + 1)));
  }
}
const id = (b) => b.value.split("/").pop();
const pause = () => new Promise((s) => setTimeout(s, 1000));

// Each item's continents, a few hundred items a query.
async function continentsOf(list) {
  const got = {};
  for (let i = 0; i < list.length; i += 300) {
    for (const b of await ask(`SELECT ?i ?c WHERE { VALUES ?i { ${list.slice(i, i + 300).map((q) => `wd:${q}`).join(" ")} } ?i wdt:P30 ?c }`)) {
      (got[id(b.i)] ??= []).push(id(b.c));
    }
    await pause();
  }
  for (const k in got) got[k] = [...new Set(got[k])].sort();
  return Object.fromEntries(Object.entries(got).sort(([a], [b]) => a.localeCompare(b)));
}

const values = countries.map((q) => `wd:${q}`).join(" ");
const groups = {};
for (const g of Object.keys(GROUPS)) {
  const bound = await ask(`SELECT DISTINCT ?c WHERE { VALUES ?c { ${values} }
    { ?c wdt:P361 wd:${g} } UNION { ?c wdt:P706 wd:${g} } UNION { wd:${g} wdt:P527 ?c } UNION { wd:${g} wdt:P17 ?c } }`);
  groups[g] = bound.map((b) => id(b.c)).sort();
  await pause();
}
// The English names of the continents and groups, for a build that finds no OSM name.
const named = [...Object.keys(CONTINENTS), ...Object.keys(GROUPS)];
const names = Object.fromEntries((await ask(`SELECT ?i ?l WHERE { VALUES ?i { ${named.map((q) => `wd:${q}`).join(" ")} } ?i rdfs:label ?l FILTER(lang(?l) = 'en') }`))
  .map((b) => [id(b.i), b.l.value]).sort(([a], [b]) => a.localeCompare(b)));

const facts = { source: "Wikidata, CC0", countries: await continentsOf(countries), regions: await continentsOf(regions), groups, names };
writeFileSync(out, JSON.stringify(facts, null, 1) + "\n");
console.log(`${countries.length} countries (${Object.keys(facts.countries).length} with a continent), ${regions.length} regions (${Object.keys(facts.regions).length}), ${Object.keys(groups).length} groups`);
