// Numbers export cells: " \t1.234,56 ", "-" for zero, "(34,34)" for negatives.
const BR_NUMBER = /^\(?\d{1,3}(\.\d{3})*,\d{2}\)?$/;

export function isBrNumber(cell: string): boolean {
  const s = cell.trim();
  return s === "-" || (BR_NUMBER.test(s) && s.startsWith("(") === s.endsWith(")"));
}

/** Parses a pt-BR formatted cell into integer cents. Throws on anything else. */
export function parseBrCents(cell: string): number {
  const s = cell.trim();
  if (!isBrNumber(s)) throw new Error(`Not a pt-BR number: ${JSON.stringify(cell)}`);
  if (s === "-") return 0;
  const negative = s.startsWith("(");
  const cents = Number(s.replace(/[().]/g, "").replace(",", ""));
  return negative ? -cents : cents;
}
