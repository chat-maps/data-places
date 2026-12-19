// Part of the file format: a change here is a new format VERSION (format.js).

// Letters that are letters of their own, not a letter with an accent, so
// decomposing leaves them: folded to what someone typing without them types
// ("Wrocław" → "wroclaw", "Straße" → "strasse", "Diyarbakır" → "diyarbakir").
const FOLD = { ł: "l", ø: "o", đ: "d", ð: "d", ħ: "h", ı: "i", ŧ: "t", ß: "ss", æ: "ae", œ: "oe", þ: "th" };
const FOLDED = new RegExp(`[${Object.keys(FOLD).join("")}]`, "gu");

// Accents go from Latin, Greek and Cyrillic letters ("Café" is "cafe"); in other scripts
// the marks are the letters' own, and stay: バス (bus) isn't ハス (lotus), and Hindi's and
// Thai's vowels are marks (दिल्ली, กรุงเทพ). (As chat-maps/website's norm, but left
// decomposed, as keys and queries both are: so that Korean typed partway, "서우", is
// the start of "서울", as its letters are.)
const ACCENTED = /([\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}])\p{M}+/gu;

/** Lowercased, decomposed, without accents (see ACCENTED), and with FOLD's letters folded. */
export function fold(s) {
  return String(s ?? "")
    .normalize("NFKD")
    .toLowerCase()
    .replace(ACCENTED, "$1")
    .replace(FOLDED, (c) => FOLD[c]);
}

/**
 * The form keys and queries are compared in: folded (see fold), with every
 * character that is not a letter, a letter's mark (see ACCENTED) or a digit removed.
 * "St. Albert" → "stalbert", "Zürich" → "zurich", "Łódź" → "lodz", "東京" → "東京".
 */
export function normalize(s) {
  return fold(s).replace(/[^\p{L}\p{M}\p{N}]/gu, "");
}
