/** The id of the normalization below, stored in every index file. */
export const NORMALIZATION = "nfkd-lower-nomarks-fold-alnum-2";

// Letters that are letters of their own, not a letter with an accent, so
// decomposing leaves them: folded to what someone typing without them types
// ("Wrocław" → "wroclaw", "Straße" → "strasse", "Diyarbakır" → "diyarbakir").
const FOLD = { ł: "l", ø: "o", đ: "d", ð: "d", ħ: "h", ı: "i", ŧ: "t", ß: "ss", æ: "ae", œ: "oe", þ: "th" };
const FOLDED = new RegExp(`[${Object.keys(FOLD).join("")}]`, "gu");

/** Lowercased, decomposed, without accents, and with FOLD's letters folded. */
export function fold(s) {
  return String(s ?? "")
    .normalize("NFKD")
    .toLowerCase()
    .replace(/\p{M}+/gu, "")
    .replace(FOLDED, (c) => FOLD[c]);
}

/**
 * The form keys and queries are compared in: folded (see fold), with every
 * character that is not a letter or digit removed.
 * "St. Albert" → "stalbert", "Zürich" → "zurich", "Łódź" → "lodz", "東京" → "東京".
 */
export function normalize(s) {
  return fold(s).replace(/[^\p{L}\p{N}]/gu, "");
}
