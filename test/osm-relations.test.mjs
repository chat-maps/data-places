import { test } from "node:test";
import assert from "node:assert/strict";
import { DuckDBInstance } from "@duckdb/node-api";
import { closeGaps, readRelations, readSkiSites } from "../tools/osm-relations.mjs";

const POPULATION = (x) => `TRY_CAST(regexp_replace(regexp_extract(${x}, '^[\\d ,.]*\\d'), '[ ,.]', '', 'g') AS BIGINT)`;

test("readRelations loads named boundaries and places, with their way members", async () => {
  const db = await (await DuckDBInstance.create(":memory:")).connect();
  await db.run("LOAD spatial");
  await readRelations((s) => db.run(s), new URL("fixtures/relations.osm.pbf", import.meta.url).pathname, POPULATION);
  const rows = async (s) => (await db.runAndReadAll(s)).getRowObjectsJson();
  const rels = await rows("SELECT oid, type, name, name_en, lvl, place, population, wikidata, label, centre, tags FROM rels ORDER BY oid");
  // r3 (a route) and r4 (no name) are left out.
  assert.deepEqual(rels.map((r) => r.oid), ["1", "2"]);
  assert.deepEqual({ ...rels[0], tags: JSON.parse(rels[0].tags) }, {
    oid: "1", type: "boundary", name: "Ilha da Eva", name_en: "Eve", lvl: 8, place: null,
    population: "1234", wikidata: "Q42", label: "1", centre: "2",
    tags: { type: "boundary", boundary: "administrative", admin_level: "8", name: "Ilha da Eva", "name:en": "Eve", population: "1,234", wikidata: "Q42;Q43" },
  });
  assert.equal(rels[1].place, "island");
  // An empty role counts as outer; node and relation members are dropped.
  assert.deepEqual(await rows("SELECT oid, wid, role FROM members ORDER BY oid, wid"), [
    { oid: "1", wid: "10", role: "outer" }, { oid: "1", wid: "11", role: "outer" },
    { oid: "1", wid: "12", role: "inner" }, { oid: "2", wid: "11", role: "outer" },
  ]);
});

test("closeGaps joins the nearest dangling ends first, each once", () => {
  // Two gaps: 0-1 is ~111 m, 2-3 is ~1.1 km; 1-2 is nearer than 2-3 but 1 is taken.
  const ends = [[0, 0], [0.001, 0], [0.005, 0], [0.015, 0]];
  assert.deepEqual(closeGaps(ends), [
    [[0, 0], [0.001, 0]],
    [[0.005, 0], [0.015, 0]],
  ]);
});

test("closeGaps leaves gaps longer than the limit, and an odd end over", () => {
  assert.deepEqual(closeGaps([[0, 0], [2, 0]], 100000), []);
  assert.equal(closeGaps([[0, 0], [0.001, 0], [0.002, 0]]).length, 1);
});

test("readSkiSites outlines a site=piste relation around its runs, lifts, nodes and runs' relations", async () => {
  // fixtures/ski-sites.osm.pbf: r21 "Hill" has a run (w10), a lift (w11), a node (n4) and a
  // route=piste (r20, w12 further out); r22 "Tiny" has only two nodes, so isn't outlined.
  const db = await (await DuckDBInstance.create(":memory:")).connect();
  await db.run("LOAD spatial");
  await readSkiSites((s) => db.run(s), new URL("fixtures/ski-sites.osm.pbf", import.meta.url).pathname);
  const rows = (await db.runAndReadAll(`SELECT properties::VARCHAR AS p, ST_XMin(g) AS w, ST_YMin(g) AS s, ST_XMax(g) AS e, ST_YMax(g) AS n
    FROM (SELECT properties, ST_GeomFromGeoJSON(geometry) AS g FROM sites)`)).getRowObjectsJson();
  assert.equal(rows.length, 1);
  const p = JSON.parse(rows[0].p);
  assert.deepEqual([p["@type"], p["@id"], p.name, p.site], ["relation", "21", "Hill", "piste"]);
  // Around all of it (0,0 to 0.03,0.02, from the route's run), 50 m (0.0005°) out.
  const box = [rows[0].w, rows[0].s, rows[0].e, rows[0].n].map((x) => Math.round(x * 1e4) / 1e4);
  assert.deepEqual(box, [-0.0005, -0.0005, 0.0305, 0.0205]);
});
