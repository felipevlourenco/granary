import { desc, eq } from "drizzle-orm";
import type { UserId } from "../auth";
import type { Db } from "../db/client";
import { accounts, categories, categoryGroups, exchangeRates, paymentMethods } from "../db/schema";
import { TRANSFER_METHOD } from "../schemas/payment-method.schema";

// What a new person starts with (ADR-019, T63): a chart of accounts they edit in Cadastros, copied to them
// at first sign-in. The groups and codes follow the plano de contas of the sheets, trimmed.

type Kind = "income" | "expense" | "transfer";

/** [code, name, kind?]: "expense" unless said. F10 is the one the app pays card bills with (found by its role). */
const GROUPS: { name: string; categories: [string, string, Kind?][] }[] = [
  { name: "Receita", categories: [["R1", "Salário / Renda autônoma", "income"], ["R2", "Férias e 13º salário", "income"], ["R3", "Receita extra (aluguel, restituição IR)", "income"], ["R4", "Outras receitas", "income"]] },
  { name: "Alimentação", categories: [["A1", "Supermercado"], ["A2", "Padaria / Feira"], ["A3", "Refeição fora de casa"]] },
  { name: "Moradia", categories: [["M1", "Aluguel / Prestação do imóvel"], ["M2", "Condomínio"], ["M3", "Água"], ["M4", "Energia elétrica / Gás"], ["M5", "Internet / Telefone"], ["M6", "Manutenção / Reforma"]] },
  { name: "Educação", categories: [["E1", "Mensalidade escolar"], ["E2", "Material escolar"], ["E3", "Cursos"]] },
  { name: "Animais", categories: [["C1", "Ração / Banho e tosa"], ["C2", "Veterinário / Medicamentos"]] },
  { name: "Saúde", categories: [["S1", "Plano de saúde"], ["S2", "Medicamentos"], ["S3", "Médicos / Dentista / Terapia"]] },
  { name: "Transporte", categories: [["T1", "Ônibus / Metrô / Táxi"], ["T2", "Combustível / Estacionamento"], ["T3", "Seguro / IPVA / Licenciamento"], ["T4", "Manutenção do veículo"]] },
  { name: "Pessoais", categories: [["P1", "Vestuário / Calçados"], ["P2", "Cuidados pessoais"], ["P3", "Assinaturas"]] },
  { name: "Lazer", categories: [["L1", "Cinema / Shows"], ["L2", "Viagens"], ["L3", "Restaurantes / Bares"]] },
  {
    name: "Serviços Financeiros",
    categories: [["F1", "Empréstimos / Financiamentos"], ["F2", "Seguros"], ["F3", "Investimentos"], ["F4", "Tarifas bancárias / Juros"], ["F5", "Imposto de Renda"], ["F9", "Saque", "transfer"], ["F10", "Pagamento de fatura", "transfer"]],
  },
];
const BILL_PAYMENT = "F10";

/** The accounts, in the dashboard's order. Opening balance 0 from 1 Jan of the year of the first sign-in. */
const ACCOUNTS: { key: string; name: string; type: "account" | "cash" | "investment" }[] = [
  { key: "corrente", name: "Conta Corrente", type: "account" },
  { key: "dinheiro", name: "Dinheiro", type: "cash" },
  { key: "investimentos", name: "Investimentos", type: "investment" },
];

/** Methods with the accounts they take from and put into; no card (a card brings its own method), and TR has no legs. */
const METHODS: { code: string; name: string; from?: string; to?: string; kind: "spend" | "income" | "transfer" }[] = [
  { code: "DP", name: "Depósito", to: "corrente", kind: "income" },
  { code: "DB", name: "Débito", from: "corrente", kind: "spend" },
  { code: "DI", name: "Dinheiro", from: "dinheiro", kind: "spend" },
  { code: "RD", name: "Recibo em dinheiro", to: "dinheiro", kind: "income" },
  { code: "SQ", name: "Saque", from: "corrente", to: "dinheiro", kind: "transfer" },
  { code: "IV", name: "Investimento", from: "corrente", to: "investimentos", kind: "transfer" },
  { code: TRANSFER_METHOD, name: "Transferência", kind: "transfer" },
];

export const DEFAULT_SET = { groups: GROUPS, accounts: ACCOUNTS, methods: METHODS, billPaymentCode: BILL_PAYMENT };

/**
 * Gives the user the default set, in one transaction, only when they have no categories, methods or
 * accounts yet: a second call, or a user with data, changes nothing. Returns whether it copied.
 */
export async function ensureDefaults(db: Db, userId: UserId, now = new Date()): Promise<boolean> {
  return db.transaction(async (tx) => {
    for (const table of [categories, paymentMethods, accounts]) {
      if ((await tx.select({ id: table.userId }).from(table).where(eq(table.userId, userId)).limit(1)).length) return false;
    }

    const accountIds = new Map<string, number>();
    for (const [i, a] of ACCOUNTS.entries()) {
      const [row] = await tx
        .insert(accounts)
        .values({ userId, name: a.name, type: a.type, sortOrder: i + 1, openingBalanceCents: 0, openingDate: `${now.getFullYear()}-01-01` })
        .returning({ id: accounts.id });
      accountIds.set(a.key, row.id);
    }
    await tx.insert(paymentMethods).values(
      METHODS.map((m) => ({ userId, code: m.code, name: m.name, kind: m.kind, fromAccountId: m.from ? accountIds.get(m.from)! : null, toAccountId: m.to ? accountIds.get(m.to)! : null })),
    );

    let order = 0;
    for (const [g, group] of GROUPS.entries()) {
      const [{ id: groupId }] = await tx.insert(categoryGroups).values({ userId, name: group.name, sortOrder: g + 1 }).returning({ id: categoryGroups.id });
      await tx.insert(categories).values(
        group.categories.map(([code, name, kind = "expense"]) => ({
          userId,
          groupId,
          code,
          name,
          kind,
          role: code === BILL_PAYMENT ? ("card_bill_payment" as const) : null,
          sortOrder: ++order,
        })),
      );
    }
    // The daily job (T170) writes everyone's rates: a new person starts with the newest ones, not with none until tomorrow.
    const newest = new Map<string, { rate: string; updatedAt: Date }>();
    for (const row of await tx.select().from(exchangeRates).orderBy(desc(exchangeRates.updatedAt))) if (!newest.has(row.currency)) newest.set(row.currency, row);
    if (newest.size) await tx.insert(exchangeRates).values([...newest].map(([currency, { rate, updatedAt }]) => ({ userId, currency, rate, updatedAt })));
    return true;
  });
}
