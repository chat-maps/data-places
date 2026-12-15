// tools/destinations.mjs: which destinations the place index keeps.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DuckDBInstance } from "@duckdb/node-api";
import { chooseDestinations } from "../tools/destinations.mjs";

const box = (w, s, e, n) => `ST_GeomFromText('POLYGON((${w} ${s}, ${e} ${s}, ${e} ${n}, ${w} ${n}, ${w} ${s}))')`;

async function choose(rows, qranks = []) {
  const db = await (await DuckDBInstance.create(":memory:")).connect();
  await db.run("LOAD spatial");
  await db.run(`CREATE TABLE b (wikidata VARCHAR)`);
  await db.run(`CREATE TABLE q (wikidata VARCHAR, qrank BIGINT)`);
  for (const [wd, qr] of qranks) await db.run(`INSERT INTO q VALUES ('${wd}', ${qr})`);
  await db.run(`CREATE TABLE d (osm VARCHAR, name VARCHAR, kind VARCHAR, wikidata VARCHAR, ha DOUBLE, tags VARCHAR, g GEOMETRY)`);
  for (const r of rows) {
    await db.run(`INSERT INTO d VALUES ('${r.osm}', '${r.name}', '${r.kind}', ${r.wikidata ? `'${r.wikidata}'` : "NULL"}, ${r.ha}, '${JSON.stringify(r.tags || {})}', ${box(...(r.box || [0, 0, 1, 1]))})`);
  }
  await chooseDestinations((s) => db.run(s));
  return (await db.runAndReadAll("SELECT osm FROM dk ORDER BY osm")).getRows().map((r) => r[0]);
}

test("destinations: a park keeps its name when a bigger site=piste trail network shares it", async () => {
  const kept = await choose([
    { osm: "w1", name: "Wild River State Park", kind: "protected_area", ha: 2700, tags: { leisure: "nature_reserve" } },
    { osm: "r2", name: "Wild River State Park", kind: "ski_area", ha: 3100, tags: { site: "piste", type: "site" }, box: [-0.1, -0.1, 1.1, 1.1] },
  ]);
  assert.deepEqual(kept, ["w1"]);
});

test("destinations: of two drawn the same way, the bigger is kept, site=piste or not", async () => {
  assert.deepEqual(await choose([
    { osm: "w1", name: "Hill", kind: "park", ha: 30 },
    { osm: "w2", name: "Hill", kind: "park", ha: 40, box: [0, 0, 2, 2] },
  ]), ["w2"]);
  assert.deepEqual(await choose([
    { osm: "r1", name: "Hill", kind: "ski_area", ha: 30, tags: { site: "piste" } },
    { osm: "r2", name: "Hill", kind: "ski_area", ha: 40, tags: { site: "piste" }, box: [0, 0, 2, 2] },
  ]), ["r2"]);
});

test("destinations: a university with a Wikidata item, whatever its size and QRank; without one, 20 ha", async () => {
  const kept = await choose([
    { osm: "w1", name: "La Roche University", kind: "university", wikidata: "Q1", ha: 3 },
    { osm: "w2", name: "Wilson Hall", kind: "university", ha: 0.1, box: [5, 5, 6, 6] },
    { osm: "w3", name: "Big Campus", kind: "university", ha: 25, box: [7, 7, 8, 8] },
    { osm: "w4", name: "Little Park", kind: "park", wikidata: "Q4", ha: 3, box: [9, 9, 10, 10] },
  ], [["Q1", 9990], ["Q4", 9990]]);
  assert.deepEqual(kept, ["w1", "w3"]);
});
