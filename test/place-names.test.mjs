import { test } from "node:test";
import assert from "node:assert/strict";
import { shortName, parkNames, shortNameLines } from "../tools/place-names.mjs";

test("shortName drops an administrative prefix", () => {
  assert.equal(shortName("Municipality of Jasper"), "Jasper");
  assert.equal(shortName("Rural Municipality of Stuartburn"), "Stuartburn");
  assert.equal(shortName("The District Council of Grant"), "Grant");
  assert.equal(shortName("Regional Municipality of Wood Buffalo"), "Wood Buffalo");
  assert.equal(shortName("Isle of Man"), null);
  assert.equal(shortName("Kitchener"), null);
});

test("shortNameLines adds the short name unless that region already has a place by it", () => {
  const line = (osm, name, context) => [osm, name, 9, context, "0,0,1,1", 10, 0].join("\t");
  const lines = [
    line("r1", "Municipality of Jasper", "Alberta, Canada"),
    line("r2", "Region of Waterloo", "Ontario, Canada"),
    line("r3", "Waterloo", "Ontario, Canada"),
    line("r4", "Town of Waterloo", "Quebec, Canada"),
  ];
  assert.deepEqual(shortNameLines(lines).map((l) => l.split("\t").slice(0, 2).join(" ")), ["r1 Jasper", "r4 Waterloo"]);
  // Running it again over its own output adds nothing.
  assert.deepEqual(shortNameLines([...lines, ...shortNameLines(lines)]), []);
});

test("shortNameLines gives a shared short name to the better known place", () => {
  const line = (osm, name, kind, q) => [osm, name, kind, "Alberta, Canada", "0,0,1,1", q, 0].join("\t");
  const lines = [line("r1", "County of Barrhead", 4, 10), line("r2", "Town of Barrhead", 9, 12)];
  for (const order of [lines, [...lines].reverse()]) {
    assert.deepEqual(shortNameLines(order).map((l) => l.split("\t")[0]), ["r2"]);
  }
});

test("parkNames drops a park's designation", () => {
  assert.deepEqual(parkNames("Parc national des Cévennes (cœur)"), ["Cévennes (cœur)"]);
  assert.deepEqual(parkNames("Parc naturel régional du Mont-Ventoux"), ["Mont-Ventoux"]);
  assert.deepEqual(parkNames("Réserve naturelle d'Ouessant"), ["Ouessant"]);
  assert.deepEqual(parkNames("Parco dell'Appia Antica"), ["Appia Antica"]);
  assert.deepEqual(parkNames("přírodní rezervace Bukovec"), ["Bukovec"]);
  assert.deepEqual(parkNames("Ландшафтний заказник місцевого значення «Золото»"), ["Золото"]);
  assert.deepEqual(parkNames("dabas liegums „Rušonu ezera salas”"), ["Rušonu ezera salas"]);
  // With "de la", also with its article.
  assert.deepEqual(parkNames("Parc de la Villette"), ["Villette", "la Villette"]);
  // Not where the designation is a word's start, or comes last, or is all there is.
  for (const name of ["Parcours Vita", "Yosemite National Park", "Parque Nacional", "Parc de la", "Réserve de pêche"]) {
    assert.deepEqual(parkNames(name), [], name);
  }
});

test("shortNameLines lists a park also without its designation, shown by its full name", () => {
  const line = (osm, name, kind, context) => [osm, name, kind, context, "0,0,1,1", 10, 0].join("\t");
  const lines = [
    line("r1", "Parc national des Écrins", 14, "Pelvoux, France"),
    line("r2", "Parc de la Tête d'Or", 14, "Lyon, France"),
    line("r3", "Tête d'Or", 16, "Lyon, France"),
    // Only parks and protected areas.
    line("r4", "Parc de Saint-Maur", 16, "Saint-Maur, France"),
  ];
  assert.deepEqual(shortNameLines(lines).map((l) => l.split("\t")), [
    ["r1", "Écrins", "14", "Pelvoux, France", "0,0,1,1", "10", "0", "", "Parc national des Écrins"],
    ["r2", "la Tête d'Or", "14", "Lyon, France", "0,0,1,1", "10", "0", "", "Parc de la Tête d'Or"],
  ]);
  assert.deepEqual(shortNameLines([...lines, ...shortNameLines(lines)]), []);
});
