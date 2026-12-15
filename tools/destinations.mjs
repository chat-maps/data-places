// Choosing the destinations for tools/build-places-osm.mjs: which parks,
// protected areas, universities and ski areas the place index keeps.

/**
 * From d (osm, name, kind, wikidata, ha, tags as JSON, g, …), q (wikidata,
 * qrank) and b (the places' boundaries, with wikidata), into a table dk: d's
 * rows worth finding, with their qrank.
 *
 * Kept: every ski area; anything of 20 ha or more, or with a QRank of
 * 10,000 or more; and a university with a Wikidata item, whatever its size
 * or QRank (a QRank cut-off took real ones in and out week by week, Lewis &
 * Clark Law School and Universidad Finis Terrae; those without an item are
 * mostly halls and labs). Not one with a place's Wikidata item.
 *
 * One place mapped twice (a national park as both boundary=national_park and
 * boundary=protected_area, or a park's way inside its protected area): kept
 * once, the biggest, per Wikidata item and per name where their boxes
 * overlap. But a site=piste ski area (its outline a guess, the hull around
 * its runs) gives way to anything else of its name: a cross-country trail
 * network named after the park it's in (Wild River State Park) isn't the
 * park.
 */
export async function chooseDestinations(run) {
  await run(`
CREATE OR REPLACE TABLE dk AS
SELECT d.*, q.qrank FROM d LEFT JOIN q USING (wikidata)
WHERE (d.kind = 'ski_area' OR d.ha >= 20 OR q.qrank >= 10000 OR (d.kind = 'university' AND d.wikidata IS NOT NULL))
  AND (d.wikidata IS NULL OR d.wikidata NOT IN (SELECT wikidata FROM b WHERE wikidata IS NOT NULL))`);
  await run(`
DELETE FROM dk WHERE osm IN (
  SELECT osm FROM (SELECT osm, row_number() OVER (PARTITION BY wikidata ORDER BY ha DESC, osm) AS rk FROM dk WHERE wikidata IS NOT NULL)
  WHERE rk > 1)`);
  await run(`
DELETE FROM dk WHERE osm IN (
  SELECT y.osm FROM (SELECT *, coalesce(tags::JSON->>'site' = 'piste', false) AS guess FROM dk) x
    JOIN (SELECT *, coalesce(tags::JSON->>'site' = 'piste', false) AS guess FROM dk) y
    ON lower(x.name) = lower(y.name) AND x.osm <> y.osm AND ST_Intersects(ST_Envelope(x.g), ST_Envelope(y.g))
  WHERE (y.guess AND NOT x.guess)
    OR (x.guess = y.guess AND (x.ha > y.ha OR (x.ha = y.ha AND x.osm < y.osm))))`);
}
