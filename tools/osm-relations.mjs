// Helpers for tools/build-places-osm.mjs: reading relations from the PBF,
// and closing the gaps in a boundary whose rings don't close.

/**
 * The boundary and place relations with a name in an .osm.pbf, read by
 * DuckDB's ST_ReadOSM (spatial extension loaded), into two tables:
 * rels (oid, type, name, name_en, lvl, boundary, place, population, wikidata,
 * label and centre: the label and admin_centre member nodes, tags: every tag
 * as JSON) and members (oid, wid, role: the ways it's drawn with, "outer" or
 * "inner"). `population` turns a population tag's SQL into a number.
 */
export async function readRelations(run, pbf, population) {
  await run(`
CREATE OR REPLACE TEMP TABLE osm_rels AS
SELECT id AS oid, tags, refs, ref_types, ref_roles FROM ST_ReadOSM('${pbf}')
WHERE kind = 'relation' AND tags['name'] IS NOT NULL AND (tags['boundary'] = 'administrative' OR tags['place'] IS NOT NULL)
  AND tags['type'] IN ('boundary', 'multipolygon')`);
  // (An empty role reads as NULL.)
  await run(`
CREATE OR REPLACE TEMP TABLE osm_members AS
SELECT oid, unnest(refs) AS ref, unnest(ref_types)::VARCHAR AS type, coalesce(unnest(ref_roles), '') AS role,
  unnest(generate_series(1, len(refs))) AS i
FROM osm_rels`);
  await run(`
CREATE OR REPLACE TABLE rels AS
SELECT r.oid, r.tags['type'] AS type, r.tags['name'] AS name, r.tags['name:en'] AS name_en,
  TRY_CAST(r.tags['admin_level'] AS INTEGER) AS lvl, r.tags['boundary'] AS boundary, r.tags['place'] AS place,
  ${population("r.tags['population']")} AS population, regexp_extract(r.tags['wikidata'], '^Q\\d+') AS wikidata,
  n.label, n.centre, to_json(r.tags)::VARCHAR AS tags
FROM osm_rels r LEFT JOIN (
  SELECT oid,
    first(ref ORDER BY i) FILTER (WHERE type = 'node' AND role = 'label') AS label,
    first(ref ORDER BY i) FILTER (WHERE type = 'node' AND role = 'admin_centre') AS centre
  FROM osm_members GROUP BY 1) n USING (oid)`);
  await run(`
CREATE OR REPLACE TABLE members AS
SELECT oid, ref AS wid, CASE WHEN role = 'inner' THEN 'inner' ELSE 'outer' END AS role
FROM osm_members WHERE type = 'way' AND role IN ('outer', 'inner', '')`);
  await run(`DROP TABLE osm_rels; DROP TABLE osm_members`);
}

/**
 * Ski resorts mapped as a site=piste relation of their runs and lifts (and
 * of route=piste relations of runs), in an .osm.pbf that has the members and
 * the members' members (osmium tags-filter keeps them), into a table sites
 * (properties: the relation's tags as JSON, with @type and @id; geometry:
 * GeoJSON), as osmium export writes features: outlined as the hull around
 * the members, 50 m out. Relations with fewer than 3 points are left out.
 */
export async function readSkiSites(run, pbf) {
  await run(`
CREATE OR REPLACE TEMP TABLE site_rels AS
SELECT id, tags, refs, ref_types FROM ST_ReadOSM('${pbf}')
WHERE kind = 'relation' AND (tags['site'] = 'piste' OR tags['type'] = 'route')`);
  // Each site's ways and nodes, and those of the relations in it (one level down).
  await run(`
CREATE OR REPLACE TEMP TABLE site_members AS
WITH m AS (SELECT id AS rel, unnest(refs) AS ref, unnest(ref_types)::VARCHAR AS type FROM site_rels),
s AS (SELECT id FROM site_rels WHERE tags['site'] = 'piste')
SELECT m.rel AS site, m.ref, m.type FROM m JOIN s ON s.id = m.rel WHERE m.type <> 'relation'
UNION ALL
SELECT m.rel, n.ref, n.type FROM m JOIN s ON s.id = m.rel JOIN m n ON n.rel = m.ref AND n.type <> 'relation' WHERE m.type = 'relation'`);
  await run(`
CREATE OR REPLACE TEMP TABLE site_nodes AS
WITH w AS (SELECT id, unnest(refs) AS node FROM ST_ReadOSM('${pbf}') WHERE kind = 'way' AND id IN (SELECT ref FROM site_members WHERE type = 'way')),
want AS (SELECT s.site, w.node FROM site_members s JOIN w ON s.type = 'way' AND w.id = s.ref
  UNION SELECT site, ref FROM site_members WHERE type = 'node')
SELECT want.site, ST_Point(n.lon, n.lat) AS pt FROM want JOIN (SELECT id, lon, lat FROM ST_ReadOSM('${pbf}') WHERE kind = 'node') n ON n.id = want.node`);
  await run(`
CREATE OR REPLACE TABLE sites AS
SELECT to_json(map_concat(r.tags, MAP {'@type': 'relation', '@id': r.id::VARCHAR})) AS properties,
  ST_AsGeoJSON(ST_Buffer(ST_ConvexHull(ST_Collect(list(s.pt))), 0.0005))::JSON AS geometry
FROM site_nodes s JOIN site_rels r ON r.id = s.site
GROUP BY r.id, r.tags HAVING count(DISTINCT s.pt) >= 3`);
  await run(`DROP TABLE site_rels; DROP TABLE site_members; DROP TABLE site_nodes`);
}

// Distance in metres between two [lon, lat] points (good enough to rank gaps).
function metres([x1, y1], [x2, y2]) {
  const k = Math.cos(((y1 + y2) / 2) * (Math.PI / 180));
  return Math.hypot((x2 - x1) * k, y2 - y1) * 111320;
}

/**
 * The segments that close a boundary's gaps: given the dangling ends of its
 * lines (points that only one line reaches), joins the nearest pairs first,
 * each end at most once, ignoring gaps longer than maxMetres. Returns
 * [[a, b], …] as [lon, lat] pairs.
 *
 * A boundary that someone is halfway through editing (China's in November 2026,
 * along the disputed Arunachal Pradesh border) has a few such gaps, metres to
 * tens of kilometres long; closing them gives a shape that is wrong only around
 * the gaps, which is fine for finding a place's region and country.
 */
export function closeGaps(ends, maxMetres = 100000) {
  const pairs = [];
  for (let i = 0; i < ends.length; i++) {
    for (let j = i + 1; j < ends.length; j++) {
      const d = metres(ends[i], ends[j]);
      if (d <= maxMetres) pairs.push([d, i, j]);
    }
  }
  pairs.sort((a, b) => a[0] - b[0]);
  const used = new Set();
  const out = [];
  for (const [, i, j] of pairs) {
    if (used.has(i) || used.has(j)) continue;
    used.add(i);
    used.add(j);
    out.push([ends[i], ends[j]]);
  }
  return out;
}
