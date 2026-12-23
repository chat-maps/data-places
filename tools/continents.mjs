// Continents and world regions (issue 74): Europe, Asia…, Scandinavia, the Balkans…, as
// places with outlines, from OSM's countries and regions, by Wikidata's facts about them
// (tools/continents.json, from tools/continents-wikidata.mjs). OSM itself has a continent
// only as a point (place=continent), with no outline.
//
// - A continent is its countries: each country in the continents Wikidata gives it
//   ("continent", P30). A country in more than one (Russia, Turkey, Kazakhstan), or with
//   regions elsewhere (France's Guadeloupe, Spain's Canary Islands, the United States'
//   Hawaii), is cut by its regions (admin levels 3-4, Norway's counties too): each region with a continent of its
//   own in that, the rest of the country in the country's (or, where it has more than one,
//   REST's). So Europe stops at the Urals, and France in Europe is France without its
//   overseas regions.
// - Antarctica: south of 60°S (the Antarctic Treaty's), and what Wikidata puts there.
// - A world region (GROUPS) is the countries Wikidata says it has, whole (the Middle East
//   has all of Egypt), but for CLIP's: Turkey is in the Balkans only by its part in Europe.
//
// Outlines simplified to about 5 km (SIMPLIFY): a continent at the boundary file's 10 m
// would be tens of megabytes. (A country's outline takes in its territorial sea, 22 km
// out, so the coast is still inside.) Each is named and placed by OSM's object with its
// Wikidata item (a place=continent node, Scandinavia's place=region), else by the item
// alone: its id is then the item, "Q7204".
import { readFileSync } from "node:fs";

/** The continents, by Wikidata item; the name is for a build that finds no OSM name. */
export const CONTINENTS = { Q15: "Africa", Q18: "South America", Q46: "Europe", Q48: "Asia", Q49: "North America", Q51: "Antarctica", Q55643: "Oceania" };
/** World regions, by Wikidata item. */
export const GROUPS = { Q21195: "Scandinavia", Q52062: "Nordic countries", Q23522: "Balkans", Q7204: "Middle East" };

// Corrections to Wikidata's facts:
// - Its other continent items, as one of ours: Insular Oceania and the Australian
//   continent are Oceania's. Eurasia and the Americas say no more than their parts.
const SAME = { Q538: "Q55643", Q3960: "Q55643", Q5401: null, Q828: null };
// - A country in more than one continent: the continent of what its regions don't say.
//   Russia's is Sevastopol's (its other regions each say); Kazakhstan's, all but West
//   Kazakhstan's; Turkey's, the regions' slivers.
const REST = { Q159: ["Q46"], Q232: ["Q48"], Q43: ["Q48"] };
// - A country it gives none: Akrotiri and Dhekelia, on Cyprus.
const COUNTRY = { Q37362: ["Q48"] };
// - A region it gives none, where its neighbours of the same kind have one: Indonesia's
//   Papuan provinces, of which it gives Papua and Southwest Papua Oceania, not the four cut
//   from them in 2022.
const REGION = { Q5096: ["Q55643"], Q12486766: ["Q55643"], Q61439296: ["Q55643"], Q112810104: ["Q55643"] };
// - A world region's country only by its part in a continent: Turkey in the Balkans,
//   East Thrace.
const CLIP = { Q23522: { Q43: "Q46" } };

/** About 5 km, in degrees: coarse and small (Asia 46 kB of GeoJSON gzipped; at 1 km, 125 kB,
 * and of half a million towns and villages, 190 in no continent, not 188). */
export const SIMPLIFY = 0.05;
/** A country's piece smaller than this, in square degrees (about 1 km²), is a sliver between its regions' outlines and its own. */
const SLIVER = 0.0001;

/** The facts, read from tools/continents.json. */
export const readFacts = (file = new URL("./continents.json", import.meta.url)) => JSON.parse(readFileSync(file, "utf8"));

/** Wikidata's continents for an item, as ours (SAME), each once. */
export function ours(list) {
  return [...new Set((list || []).map((c) => (c in SAME ? SAME[c] : c)).filter((c) => c && c in CONTINENTS))].sort();
}

/**
 * The facts as rows: country → continents (with COUNTRY's), the rest of each country
 * (REST's, where it has more than one), region → continents, group → country (with
 * CLIP's continent, or null).
 */
export function factRows(facts) {
  const country = [], rest = [], region = [], member = [];
  for (const [q, list] of Object.entries({ ...facts.countries, ...COUNTRY })) {
    const cs = ours(list);
    for (const c of cs) country.push([q, c]);
    for (const c of cs.length === 1 ? cs : REST[q] || []) rest.push([q, c]);
  }
  for (const [q, list] of Object.entries({ ...facts.regions, ...REGION })) for (const c of ours(list)) region.push([q, c]);
  for (const [g, list] of Object.entries(facts.groups)) if (g in GROUPS) for (const q of list) member.push([g, q, CLIP[g]?.[q] ?? null]);
  return { country, rest, region, member };
}

// An outline closed (grown and shrunk by SIMPLIFY: the specks and hairlines between
// countries simplified apart, gone), then simplified.
const closed = (g) => `ST_SimplifyPreserveTopology(ST_Buffer(ST_Buffer(${g}, ${SIMPLIFY}, 2), ${-SIMPLIFY}, 2), ${SIMPLIFY})`;
const str = (s) => (s == null ? "NULL" : `'${String(s).replace(/'/g, "''")}'`);
const table = async (run, name, cols, rows) => {
  await run(`CREATE OR REPLACE TABLE ${name} (${cols.map((c) => `${c} VARCHAR`).join(", ")})`);
  for (let i = 0; i < rows.length; i += 1000) await run(`INSERT INTO ${name} VALUES ${rows.slice(i, i + 1000).map((r) => `(${r.map(str).join(", ")})`).join(", ")}`);
};

/**
 * Builds table cont (osm, name, name_en, kind, wikidata, context, g): a row per continent
 * and world region. From the place build's b (countries, regions), biso (countries the
 * index leaves out: Western Sahara), rels and pts (OSM's objects with the items), with
 * tools/boundaries.mjs.
 */
export async function writeContinents({ run, all, step, facts = readFacts() }) {
  step("continents…");
  const rows = factRows(facts);
  await table(run, "cf_country", ["wikidata", "cont"], rows.country);
  await table(run, "cf_rest", ["wikidata", "cont"], rows.rest);
  await table(run, "cf_region", ["wikidata", "cont"], rows.region);
  await table(run, "cf_member", ["grp", "wikidata", "clip"], rows.member);
  await table(run, "cf_name", ["wikidata", "name", "kind"], [...Object.keys(CONTINENTS).map((q) => [q, facts.names?.[q] || CONTINENTS[q], "continent"]), ...Object.keys(GROUPS).map((q) => [q, facts.names?.[q] || GROUPS[q], "world_region"])]);
  await run(`
CREATE OR REPLACE TABLE ccountry AS
SELECT oid, wikidata, g FROM b WHERE boundary = 'administrative' AND lvl = 2 AND wikidata IS NOT NULL
UNION ALL SELECT oid, wikidata, g FROM biso WHERE wikidata IS NOT NULL AND wikidata NOT IN (SELECT wikidata FROM b WHERE lvl = 2 AND wikidata IS NOT NULL)`);
  // (Countries in pieces, for finding a region's: China's outline whole is 156,000 points.)
  await run(`
CREATE OR REPLACE TABLE ccpiece AS
SELECT oid, CASE WHEN ST_NPoints(g) > 4096 THEN unnest(ST_Dump(ST_Subdivide(g, 4096))).geom ELSE g END AS g FROM ccountry`);
  // Regions with continents of their own, each in the country around a point inside it.
  await run(`
CREATE OR REPLACE TABLE cregion AS
SELECT r.oid, r.wikidata, any_value(r.g) AS g, min(c.oid) AS country
FROM (SELECT oid, wikidata, g, ST_PointOnSurface(g) AS pt FROM b
      WHERE boundary = 'administrative' AND lvl BETWEEN 3 AND 4 AND wikidata IN (SELECT wikidata FROM cf_region)) r
JOIN ccpiece c ON ST_Intersects(c.g, r.pt)
GROUP BY r.oid, r.wikidata`);
  // The regions a country is cut by: all with continents, in a country in more than one;
  // else those with one it isn't in.
  await run(`
CREATE OR REPLACE TABLE coff AS
SELECT r.oid, r.wikidata, r.g, c.wikidata AS country
FROM cregion r JOIN ccountry c ON c.oid = r.country
WHERE (SELECT count(*) FROM cf_country k WHERE k.wikidata = c.wikidata) > 1
   OR EXISTS (SELECT 1 FROM cf_region f WHERE f.wikidata = r.wikidata
              AND NOT EXISTS (SELECT 1 FROM cf_country k WHERE k.wikidata = c.wikidata AND k.cont = f.cont))`);
  // A country's pieces, each in its continents: the regions cut out, and the rest (its
  // polygons, but slivers along the regions' edges). A polygon of the rest in none of the
  // country's other regions, open sea or islands that are no region (the territorial sea
  // around Guadeloupe, the country's, not the region's; Bonaire; Wake Island), is with the
  // region of its country nearest it: in its continents, if one cut out (Curaçao's, for
  // Bonaire), else the country's. (Not the country's biggest polygon, whatever its regions.)
  await run(`
CREATE OR REPLACE TABLE crest AS
SELECT wikidata AS country, row_number() OVER () AS i, g, row_number() OVER (PARTITION BY wikidata ORDER BY ST_Area(g) DESC) = 1 AS main FROM (
  SELECT c.wikidata, unnest(ST_Dump(CASE WHEN o.g IS NULL THEN c.g ELSE ST_Difference(c.g, o.g) END)).geom AS g
  FROM ccountry c LEFT JOIN (SELECT country, ST_Union_Agg(g) AS g FROM coff GROUP BY 1) o ON o.country = c.wikidata)
WHERE ST_Area(g) >= ${SLIVER}`);
  await run(`
CREATE OR REPLACE TABLE cother AS
SELECT r.oid, any_value(r.g) AS g, min(k.wikidata) AS country
FROM (SELECT oid, g, ST_PointOnSurface(g) AS pt FROM b
      WHERE boundary = 'administrative' AND lvl BETWEEN 3 AND 4 AND oid NOT IN (SELECT oid FROM coff)) r
JOIN ccpiece c ON ST_Intersects(c.g, r.pt)
JOIN ccountry k ON k.oid = c.oid AND k.wikidata IN (SELECT country FROM coff)
GROUP BY r.oid`);
  await run(`
CREATE OR REPLACE TABLE cring AS
SELECT n.i, f.cont FROM (
  SELECT r.i, arg_min(o.wikidata, ST_Distance(r.g, o.g)) AS region
  FROM crest r JOIN (SELECT country, wikidata, g FROM coff UNION ALL SELECT country, NULL, g FROM cother) o ON o.country = r.country
  WHERE NOT r.main AND NOT EXISTS (SELECT 1 FROM cother u WHERE u.country = r.country AND ST_Intersects(u.g, r.g))
  GROUP BY r.i) n
JOIN cf_region f ON f.wikidata = n.region`);
  await run(`
CREATE OR REPLACE TABLE cpiece AS
SELECT o.country, f.cont, o.g FROM coff o JOIN cf_region f USING (wikidata)
UNION ALL
SELECT r.country, coalesce(k.cont, f.cont), r.g
FROM crest r LEFT JOIN cring k USING (i) LEFT JOIN cf_rest f ON f.wikidata = r.country AND k.i IS NULL
WHERE coalesce(k.cont, f.cont) IS NOT NULL`);
  // The outlines: continents (Antarctica with all south of 60°S), then world regions.
  await run(`
CREATE OR REPLACE TABLE cshape AS
SELECT wikidata, ${closed("ST_Union_Agg(g)")} AS g, NULL AS context FROM (
  SELECT cont AS wikidata, ST_MakeValid(ST_SimplifyPreserveTopology(g, ${SIMPLIFY / 4})) AS g FROM cpiece
  UNION ALL SELECT 'Q51', ST_MakeEnvelope(-180, -90, 180, -60))
GROUP BY 1
UNION ALL
SELECT grp, ${closed("ST_Union_Agg(g)")},
  -- Its continent, if all its countries are in the one.
  CASE WHEN count(DISTINCT cont) = 1 THEN any_value(cont) END
FROM (
  SELECT m.grp, ST_MakeValid(ST_SimplifyPreserveTopology(c.g, ${SIMPLIFY / 4})) AS g, k.cont
  FROM cf_member m JOIN ccountry c USING (wikidata) LEFT JOIN cf_country k ON k.wikidata = m.wikidata AND (m.clip IS NULL OR k.cont = m.clip)
  WHERE m.clip IS NULL
  UNION ALL
  SELECT m.grp, ST_MakeValid(ST_SimplifyPreserveTopology(p.g, ${SIMPLIFY / 4})), p.cont
  FROM cf_member m JOIN cpiece p ON p.country = m.wikidata AND p.cont = m.clip)
GROUP BY 1`);
  // Named and placed by OSM's object with the item, if any: a place node (a continent's),
  // else a relation; its English name, else Wikidata's.
  await run(`
CREATE OR REPLACE TABLE cont AS
SELECT coalesce(o.osm, n.wikidata) AS osm, coalesce(o.name_en, n.name) AS name, o.name_en, n.kind, n.wikidata,
  ctx.name AS context, s.g
FROM cshape s JOIN cf_name n USING (wikidata)
LEFT JOIN (
  SELECT wikidata, first(osm ORDER BY rk, osm) AS osm, first(en ORDER BY rk, osm) AS name_en FROM (
    SELECT p.wikidata, 'n' || p.oid AS osm, coalesce(p.name_en, CASE WHEN p.name NOT LIKE '%;%' THEN p.name END) AS en, CASE WHEN p.place IN ('continent', 'region') THEN 0 ELSE 2 END AS rk FROM pts p
    UNION ALL SELECT r.wikidata, 'r' || r.oid, coalesce(r.name_en, CASE WHEN r.name NOT LIKE '%;%' THEN r.name END), 1 FROM rels r)
  WHERE wikidata IN (SELECT wikidata FROM cf_name) GROUP BY 1) o USING (wikidata)
LEFT JOIN cf_name ctx ON ctx.wikidata = s.context
WHERE NOT ST_IsEmpty(s.g)`);
  const made = await all(`SELECT osm, name, kind, context, ST_NPoints(g) AS points FROM cont ORDER BY kind, name`);
  step(`continents: ${made.map((c) => `${c.name} (${c.osm}, ${c.points} points)`).join(", ")}`);
  await run(`DROP TABLE cf_country; DROP TABLE cf_rest; DROP TABLE cf_member; DROP TABLE ccountry; DROP TABLE ccpiece; DROP TABLE cregion; DROP TABLE coff; DROP TABLE crest; DROP TABLE cother; DROP TABLE cring`);
  return made;
}
