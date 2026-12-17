/** The symbols an account can wear when it has no bank icon (T128): a key stored on the account, and its drawing (24 × 24, stroked). */
export const GLYPHS = {
  piggy: "M4 12.5a8 6 0 0 1 8-6h2a6 6 0 0 1 4.5 2L21 8.5V13l-2 1.5V17h-3v-1.5h-6V17H7v-3.2A5.5 5.5 0 0 1 4 12.5ZM15 11.5h.01",
  plane: "M3 13.5 21 4l-4.5 16-5-6.5-8.5-.5ZM11.5 13.5 21 4",
  chart: "M4 20V4M4 20h16M8 15l4-4 3 3 5-6",
  house: "M3.5 11 12 4l8.5 7M6 9.5V20h12V9.5M10 20v-5h4v5",
  bills: "M4 7h16v10H4ZM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5ZM7 10v4M17 10v4",
  shield: "M12 3.5 5 6v5.5c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6l-7-2.5ZM9 12l2.2 2.2L15.5 10",
  car: "M4 15v-3l2-5h12l2 5v3M4 15h16M4 15v2.5h3V15M17 15v2.5h3V15M7 12h10",
  cap: "M2.5 9.5 12 5l9.5 4.5L12 14 2.5 9.5ZM6.5 11.5v4c0 1.5 2.5 3 5.5 3s5.5-1.5 5.5-3v-4M21.5 9.5v5",
  gift: "M4 11h16v9H4ZM3 8h18v3H3ZM12 8v12M12 8c-1-3-5-3-4.5-.5.3 1.5 3 .5 4.5.5ZM12 8c1-3 5-3 4.5-.5-.3 1.5-3 .5-4.5.5Z",
  coins: "M4 7c0 1.4 3.6 2.5 8 2.5s8-1.1 8-2.5-3.6-2.5-8-2.5S4 5.6 4 7ZM4 7v5c0 1.4 3.6 2.5 8 2.5s8-1.1 8-2.5V7M4 12v5c0 1.4 3.6 2.5 8 2.5s8-1.1 8-2.5v-5",
  globe: "M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17ZM3.5 12h17M12 3.5c2.5 2.5 3.5 5.5 3.5 8.5s-1 6-3.5 8.5c-2.5-2.5-3.5-5.5-3.5-8.5s1-6 3.5-8.5Z",
  star: "M12 3.8l2.4 5 5.4.7-4 3.8 1 5.4-4.8-2.6-4.8 2.6 1-5.4-4-3.8 5.4-.7L12 3.8Z",
} as const;

export type Glyph = keyof typeof GLYPHS;
export const GLYPH_KEYS = Object.keys(GLYPHS) as [Glyph, ...Glyph[]];
export const isGlyph = (value: unknown): value is Glyph => typeof value === "string" && value in GLYPHS;
