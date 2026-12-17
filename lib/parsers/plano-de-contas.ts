import { readFile } from "node:fs/promises";
import Papa from "papaparse";

export interface PlanoEntry {
  code: string; // R1, A1, F9…
  group: string; // Grupo de contas
  subgroup: string; // Sub-grupo de contas
}

// Layout of plano-de-contas.csv, 0-based columns: 1 Código, 2 Grupo de contas,
// 3 Sub-grupo de contas. The category table starts after its header row and
// ends where the payment-method table begins (codes without digits: CC, DB…).
// Labels are only trimmed (inner spaces kept) so they match the other sheets.
const CODE = /^[A-Z]+\d+$/;

export function parsePlanoDeContas(csv: string): PlanoEntry[] {
  const rows = Papa.parse<string[]>(csv, { delimiter: ";" }).data;
  const header = rows.findIndex((r) => r[1]?.trim() === "Código" && r[2]?.trim() === "Grupo de contas");
  if (header < 0) throw new Error('Not a Plano de contas export: "Código;Grupo de contas" header not found');

  const entries: PlanoEntry[] = [];
  for (let i = header + 1; i < rows.length; i++) {
    const [code, group, subgroup] = [1, 2, 3].map((c) => rows[i][c]?.trim() ?? "");
    if (!code) continue;
    if (!CODE.test(code)) break;
    if (!group || !subgroup) throw new Error(`plano-de-contas.csv line ${i + 1} (${code}): group or subgroup missing`);
    entries.push({ code, group, subgroup });
  }
  if (entries.length === 0) throw new Error("plano-de-contas.csv: no categories found");
  return entries;
}

export async function readPlanoDeContasFile(path: string): Promise<PlanoEntry[]> {
  return parsePlanoDeContas(await readFile(path, "utf8"));
}
