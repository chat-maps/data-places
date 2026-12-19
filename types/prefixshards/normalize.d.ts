/** Lowercased, decomposed, without accents (see ACCENTED), and with FOLD's letters folded. */
export function fold(s: any): string;
/**
 * The form keys and queries are compared in: folded (see fold), with every
 * character that is not a letter, a letter's mark (see ACCENTED) or a digit removed.
 * "St. Albert" → "stalbert", "Zürich" → "zurich", "Łódź" → "lodz", "東京" → "東京".
 */
export function normalize(s: any): string;
