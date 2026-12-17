// The website the account form suggests when the name mentions a bank. Only a shortcut: any other bank's
// website is typed in the form, and the icon always comes from the website (lib/domain/bank-icon.ts).
const SITES = [
  ["ing", "ing.nl"],
  ["abn amro", "abnamro.nl"],
  ["rabobank", "rabobank.nl"],
  ["bunq", "bunq.com"],
  ["n26", "n26.com"],
  ["revolut", "revolut.com"],
  ["wise", "wise.com"],
  ["trade republic", "traderepublic.com"],
  ["nubank", "nubank.com.br"],
  ["itau", "itau.com.br"],
  ["bradesco", "bradesco.com.br"],
  ["banco do brasil", "bb.com.br"],
  ["caixa", "caixa.gov.br"],
  ["inter", "inter.co"],
];

/** The website of the bank `name` mentions as whole words ("ING joint", not "Savings"), or "". */
export function suggestedBankSite(name: string): string {
  const words = ` ${name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ")} `;
  return SITES.find(([bank]) => words.includes(` ${bank} `))?.[1] ?? "";
}
