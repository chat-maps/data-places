// Short names for places whose OSM name starts with an administrative word:
// "Municipality of Jasper" is what people call Jasper. Used by
// tools/place-index.mjs to also index such places under the short name, so
// search (which finds places by the start of their name) finds them. Likewise
// parks and protected areas whose name starts with a designation ("Parc
// national des Cévennes").

import { normalize } from "../src/places.js";

// Longest first, so "Rural Municipality of" wins over "Municipality of".
const PREFIXES = [
  "Corporation of the", "District Council of", "Council of",
  "Regional Municipality of", "Rural Municipality of", "Municipal District of", "Municipality of",
  "Regional District of", "District of", "Summer Village of", "Village of",
  "Rural Community of", "Community of", "Rural City of", "City of", "Town of", "Township of",
  "Shire of", "Borough of", "County of", "Region of", "Province of", "Prefecture of", "Hamlet of",
].sort((a, b) => b.length - a.length);

const PREFIX = new RegExp(`^(?:the )?(?:${PREFIXES.join("|")}) (.+)$`, "i");

/** "Municipality of Jasper" → "Jasper"; null when the name has no such prefix. */
export function shortName(name) {
  return PREFIX.exec(name.trim())?.[1].trim() || null;
}

// Designations that start the local names of parks and protected areas:
// "Parc national des Cévennes" is found by "cevennes". Only where the
// designation comes first: English and German mostly put it last
// ("Yosemite National Park", "Hohe Tauern Nationalpark") or name parks in
// English as well. Matched without case, then an article (de, des, della...).
const DESIGNATIONS = [
  // French
  "Parc national", "Parc naturel régional", "Parc naturel", "Parc", "Réserve naturelle nationale", "Réserve naturelle régionale",
  "Réserve naturelle", "Réserve biologique dirigée", "Réserve biologique intégrale", "Réserve biologique", "Réserve écologique",
  "Réserve de biosphère", "Réserve de faune", "Réserve",
  // Spanish, Portuguese, Catalan
  "Parque nacional", "Parque natural municipal", "Parque regional municipal", "Parque natural", "Parque regional", "Parque estadual", "Parque estatal", "Parque provincial", "Parque municipal",
  "Parque metropolitano", "Parque ecológico", "Parque urbano", "Parque", "Parc natural", "Reserva natural privada", "Reserva natural de la sociedad civil", "Reserva natural", "Reserva nacional",
  "Reserva biológica", "Reserva ecológica", "Reserva forestal", "Reserva provincial", "Reserva extrativista", "Reserva de la biósfera",
  "Reserva de la biosfera", "Reserva da biosfera", "Reserva de biósfera", "Reserva de biosfera", "Reserva", "Monumento natural", "Refugio de vida silvestre", "Refúgio de vida silvestre",
  "Santuario de la naturaleza", "Santuario de fauna y flora", "Estação ecológica", "Área de proteção ambiental",
  "Área de protección de flora y fauna", "Área natural protegida", "Área de conservación ecológica", "Área de conservación",
  // Italian
  "Parco nazionale", "Parco naturale regionale", "Parco naturale", "Parco regionale", "Parco", "Riserva naturale statale",
  "Riserva naturale regionale", "Riserva naturale orientata", "Riserva naturale integrale", "Riserva naturale",
  "Area naturale protetta di interesse locale", "Monumento naturale",
  // Czech, Slovak, Polish, Slovenian, Croatian, Serbian
  "Národní park", "Národní přírodní rezervace", "Národní přírodní památka", "Přírodní rezervace", "Přírodní památka", "Přírodní park",
  "Chráněná krajinná oblast", "Národný park", "Chránená krajinná oblasť", "Park narodowy", "Park krajobrazowy", "Rezerwat przyrody",
  "Rezerwat", "Gozdni rezervat", "Krajinski park", "Nacionalni park", "Park prirode", "Spomenik prirode", "Парк природе", "Национални парк",
  // Latvian
  "Dabas liegums", "Dabas parks", "Nacionālais parks", "Aizsargājamo ainavu apvidus",
  // Ukrainian, Belarusian, Russian ("Ботанічний заказник місцевого значення «…»")
  "Національний природний парк", "Регіональний ландшафтний парк", "Природний заповідник", "Заповідне урочище", "Лісове заповідне урочище",
  "Парк-пам'ятка садово-паркового мистецтва", "Парк-пам’ятка садово-паркового мистецтва",
  "Государственный природный заказник", "Национальный парк", "Природный парк", "Памятник природы", "Охраняемый ландшафт",
  // Indonesian, Vietnamese
  "Taman nasional", "Taman hutan raya", "Hutan lindung", "Suaka margasatwa", "Cagar alam", "Vườn quốc gia", "Khu bảo tồn thiên nhiên",
].map((d) => d.replace(/ /g, "\\s+"));
// Any one word, then заказник (заказнік): "Гідрологічний заказник".
// Then "пам'ятка природи" likewise: "Ботанічна пам'ятка природи".
DESIGNATIONS.push("\\p{L}+\\s+заказни[кі]", "\\p{L}+\\s+пам['’]ятка\\s+природи");
// "Of local significance", and so on: "Ландшафтний заказник місцевого значення".
const SIGNIFICANCE = "(?:\\s+(?:місцевого|загальнодержавного|местного|регионального|федерального)\\s+значення|\\s+(?:местного|регионального|федерального)\\s+значения)?";
// Then a space, after "of" or not: "de ", "des ", "d'", "dell'"; "de la "
// and "de l'" keep their article as a second name ("Villette", "La Villette").
const ARTICLE = "\\s+(?:de\\s+(la\\s+|los\\s+|las\\s+|l['’])|(?:de|del|du|des|da|do|dos|das|della|delle|dello|degli|dei|di)\\s+(?=\\S)|(?:d|dell)['’])?";
const DESIGNATED = new RegExp(`^(?:${DESIGNATIONS.sort((a, b) => b.length - a.length).join("|")})${SIGNIFICANCE}${ARTICLE}(.+)$`, "iu");
// Words of the designations, which alone are no name: "Parque Nacional".
const GENERIC = new Set(DESIGNATIONS.flatMap((d) => d.split("\\s+")).map((w) => normalize(w)));
// The name after a designation, in quotes or not: «Переладино», „Ādaži”, "Bukovec".
const QUOTED = /^["'«„“”‘’]+(.+?)["'»“”‘’]+$/u;

/**
 * The names of a park or protected area without its designation:
 * "Parc national des Cévennes (cœur)" → ["Cévennes (cœur)"], "Parc de la
 * Villette" → ["Villette", "la Villette"]; none when the name doesn't start
 * with a designation, or nothing but generic words is left after it.
 * @returns {string[]}
 */
export function parkNames(name) {
  const m = DESIGNATED.exec(name.trim());
  if (!m) return [];
  const rest = m[2].trim();
  const unquoted = QUOTED.exec(rest)?.[1].trim() || rest;
  const words = normalize(unquoted).split(" ");
  // Not "Réserve de pêche" (a reserve for fishing), nor "Parque Nacional".
  if (/^\p{Ll}/u.test(unquoted) || words.join("").length < 3 || words.every((w) => GENERIC.has(w))) return [];
  return m[1] ? [unquoted, `${m[1].replace(/\s+$/, " ")}${unquoted}`] : [unquoted];
}

// KINDS' park and protected_area (src/places.js).
const PARK_KINDS = new Set(["14", "15"]);

/**
 * Extra index lines for places listed under a long administrative name, each
 * the same place under its short name; and for parks and protected areas
 * listed under a designation, the same place under the rest of its name,
 * shown by its full name (parkName). Skipped when another place in the same
 * region already has that name (Region of Waterloo stays out of "Waterloo",
 * Ontario, where the city is). Lines come out best known first.
 * @param {string[]} lines  index lines, see src/places.js
 * @returns {string[]}
 */
export function shortNameLines(lines) {
  const rows = lines.map((l) => l.split("\t"));
  const taken = new Set(rows.map(([, name, , context]) => `${normalize(name)}|${context}`));
  const out = [];
  // When two places share a short name (Town of Barrhead, County of Barrhead),
  // the better known one gets it, then the smaller kind.
  const order = [...rows].sort((a, b) => b[5] - a[5] || b[2] - a[2]);
  for (const row of order) {
    const short = shortName(row[1]);
    if (short) {
      const k = `${normalize(short)}|${row[3]}`;
      if (taken.has(k)) continue;
      taken.add(k);
      out.push([row[0], short, ...row.slice(2)].join("\t"));
    } else if (PARK_KINDS.has(row[2])) {
      for (const name of parkNames(row[1])) {
        const k = `${normalize(name)}|${row[3]}`;
        if (taken.has(k)) continue;
        taken.add(k);
        // Shown by its full name (or the name its line shows): the designation says what it is.
        out.push([row[0], name, ...row.slice(2, 7), row[7] || "", row[8] || row[1]].join("\t"));
      }
    }
  }
  return out;
}
