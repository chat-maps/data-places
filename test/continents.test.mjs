// tools/continents.mjs on a tiny place build: continents from countries, their
// regions, and Wikidata's facts about them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DuckDBInstance } from "@duckdb/node-api";
import { writeContinents, factRows, ours } from "../tools/continents.mjs";

const box = (w, s, e, n) => `ST_GeomFromText('POLYGON((${w} ${s}, ${e} ${s}, ${e} ${n}, ${w} ${n}, ${w} ${s}))')`;

test("Wikidata's other continent items are ours, or nothing", () => {
  assert.deepEqual(ours(["Q538", "Q3960"]), ["Q55643"]);
  assert.deepEqual(ours(["Q46", "Q48", "Q5401"]), ["Q46", "Q48"]);
  assert.deepEqual(ours(["Q828"]), []);
});

test("a country in two continents: the rest of it in REST's, not both", () => {
  const { rest } = factRows({ countries: { Q43: ["Q46", "Q48"], Q1: ["Q46"] }, regions: {} });
  assert.deepEqual(rest.filter(([q]) => q === "Q1" || q === "Q43").sort(), [["Q1", "Q46"], ["Q43", "Q48"]]);
});

test("continents from countries cut by their regions", async () => {
  const db = await (await DuckDBInstance.create(":memory:")).connect();
  await db.run("LOAD spatial");
  const run = (s) => db.run(s), all = async (s) => (await db.runAndReadAll(s)).getRowObjectsJson();
  // Country F (Europe): a mainland, with region M, and an overseas region I (North America),
  // an island whose territorial sea (F's, not I's) is a ring round it. Country T (Turkey's
  // item: Europe and Asia) by its regions E and A. Country G (Europe).
  await run(`CREATE TABLE b (oid BIGINT, wikidata VARCHAR, boundary VARCHAR, lvl INTEGER, kind VARCHAR, g GEOMETRY)`);
  await run(`INSERT INTO b VALUES
    (1, 'QF', 'administrative', 2, 'country', ST_Union(${box(0, 40, 10, 50)}, ${box(-60, 10, -58, 12)})),
    (2, 'QM', 'administrative', 4, 'region', ${box(0, 40, 10, 50)}),
    (3, 'QI', 'administrative', 4, 'region', ${box(-59.5, 10.5, -58.5, 11.5)}),
    (4, 'Q43', 'administrative', 2, 'country', ${box(20, 30, 40, 40)}),
    (5, 'QE', 'administrative', 4, 'region', ${box(20, 35, 25, 40)}),
    (6, 'QA', 'administrative', 4, 'region', ST_Union(${box(25, 30, 40, 40)}, ${box(20, 30, 25, 35)})),
    (7, 'QG', 'administrative', 2, 'country', ${box(12, 40, 18, 46)})`);
  await run(`CREATE TABLE biso AS SELECT * FROM b WHERE false`);
  // OSM's Europe: a place=continent node, named in two languages, English apart.
  await run(`CREATE TABLE pts AS SELECT 5 AS oid, 'Europa;Europe' AS name, 'Europe' AS name_en, 'continent' AS place, 'Q46' AS wikidata, ST_Point(15, 50) AS g`);
  await run(`CREATE TABLE rels (oid BIGINT, name VARCHAR, name_en VARCHAR, place VARCHAR, wikidata VARCHAR)`);
  const facts = {
    countries: { QF: ["Q46"], Q43: ["Q46", "Q48"], QG: ["Q46"] },
    regions: { QI: ["Q49"], QE: ["Q46"], QA: ["Q48"] },
    names: {},
  };
  const made = await writeContinents({ run, all, step: () => {}, facts });
  const at = async (name, x, y) => (await all(`SELECT ST_Intersects(g, ST_Point(${x}, ${y})) AS hit FROM cont WHERE name = '${name}'`))[0]?.hit;
  // Europe: F's mainland, Turkey's E, G; not the island nor the sea round it.
  assert.deepEqual(await Promise.all([[5, 45], [22, 38], [15, 43], [-59, 11], [-59.8, 11]].map(([x, y]) => at("Europe", x, y))), [true, true, true, false, false]);
  // North America: the island and its sea. Asia: Turkey's A.
  assert.deepEqual(await Promise.all([at("North America", -59, 11), at("North America", -59.8, 11), at("Asia", 30, 35), at("Asia", 22, 38)]), [true, true, true, false]);
  // Named and placed by OSM's node; one with none, by its item.
  const byName = Object.fromEntries(made.map((c) => [c.name, c]));
  assert.equal(byName.Europe.osm, "n5");
  assert.equal(byName.Asia.osm, "Q48");
  assert.deepEqual(made.map((c) => c.name).sort(), ["Antarctica", "Asia", "Europe", "North America"]);
});

test("places of any level in a continent of their own (ANY): out of their country, and of a region around them", async () => {
  const db = await (await DuckDBInstance.create(":memory:")).connect();
  await db.run("LOAD spatial");
  const run = (s) => db.run(s), all = async (s) => (await db.runAndReadAll(s)).getRowObjectsJson();
  // Country N (Europe): a province, and Bonaire, a municipality (level 8), far off; and its
  // part L (Europe), which has Saba's sea: Saba's boundary is its island. Country X
  // (Europe): the French Southern and Antarctic Lands (two continents, REGION's: Antarctica),
  // with the Scattered Islands (Africa) inside it.
  await run(`CREATE TABLE b (oid BIGINT, wikidata VARCHAR, boundary VARCHAR, lvl INTEGER, kind VARCHAR, g GEOMETRY)`);
  await run(`INSERT INTO b VALUES
    (1, 'QN', 'administrative', 2, 'country', ST_Union(ST_Union(${box(0, 50, 10, 55)}, ${box(-69, 11, -67, 13)}), ${box(-64, 17, -63, 18)})),
    (8, 'QL', 'administrative', 3, 'region', ST_Union(${box(0, 50, 10, 55)}, ${box(-64, 17, -63, 18)})),
    (9, 'Q25528', 'administrative', 8, 'locality', ${box(-63.6, 17.4, -63.4, 17.6)}),
    (2, 'QP', 'administrative', 4, 'region', ${box(0, 50, 10, 55)}),
    (3, 'Q25396', 'administrative', 8, 'locality', ${box(-68.5, 11.5, -67.5, 12.5)}),
    (4, 'QX', 'administrative', 2, 'country', ST_Union(${box(20, 40, 30, 50)}, ST_Union(${box(60, -50, 70, -40)}, ${box(40, -16, 43, -12)}))),
    (5, 'QY', 'administrative', 4, 'region', ${box(20, 40, 30, 50)}),
    (6, 'Q129003', 'administrative', 4, 'region', ST_Union(${box(60, -50, 70, -40)}, ${box(40, -16, 43, -12)})),
    (7, 'Q190571', 'administrative', 8, 'locality', ${box(40.5, -15.5, 42.5, -12.5)})`);
  await run(`CREATE TABLE biso AS SELECT * FROM b WHERE false`);
  await run(`CREATE TABLE pts (oid BIGINT, name VARCHAR, name_en VARCHAR, place VARCHAR, wikidata VARCHAR, g GEOMETRY)`);
  await run(`CREATE TABLE rels (oid BIGINT, name VARCHAR, name_en VARCHAR, place VARCHAR, wikidata VARCHAR)`);
  const facts = { countries: { QN: ["Q46"], QX: ["Q46"] }, regions: { QY: ["Q46"], QL: ["Q46"], Q129003: ["Q15", "Q51"] }, names: {} };
  await writeContinents({ run, all, step: () => {}, facts });
  const at = async (name, x, y) => (await all(`SELECT ST_Intersects(g, ST_Point(${x}, ${y})) AS hit FROM cont WHERE name = '${name}'`))[0]?.hit ?? false;
  // Bonaire, and the sea round it: North America's, not Europe's.
  assert.deepEqual(await Promise.all([at("North America", -68, 12), at("North America", -68.8, 12), at("Europe", -68, 12), at("Europe", 5, 52)]), [true, true, false, true]);
  // Saba and the sea round it: North America's; L's sea further off, Europe's.
  assert.deepEqual(await Promise.all([at("North America", -63.5, 17.5), at("North America", -63.3, 17.5), at("Europe", -63.3, 17.5), at("Europe", -63.1, 17.9)]), [true, true, false, true]);
  // The Scattered Islands: Africa's alone; the rest of the territory, Antarctica's alone.
  assert.deepEqual(await Promise.all([at("Africa", 41.5, -14), at("Antarctica", 41.5, -14), at("Antarctica", 65, -45), at("Africa", 65, -45)]), [true, false, true, false]);
});
