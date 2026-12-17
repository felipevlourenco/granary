import { and, asc, count, eq, inArray, sql } from "drizzle-orm";
import type { UserId } from "../auth";
import type { Db } from "../db/client";
import { accounts, cards, paymentMethods, transactions } from "../db/schema";
import type { Currency } from "../currency";
import { type MethodInput, TRANSFER_METHOD } from "../schemas/payment-method.schema";
import { proposeFundingCodes } from "../funding";
import { balanceWith } from "./accounts";
import { lockLedger, monthsOfLaunches, touchesClosedMonth } from "./closed-months";
import { payingMethodCodes } from "./cards";
import { fail, type Outcome, type Refusal } from "./refusal";
import { monthDates } from "./reference-month";
import { ownedBy } from "./scope";

export interface MethodRow {
  code: string;
  name: string;
  kind: "spend" | "income" | "transfer" | "card";
  fromAccountId: number | null;
  toAccountId: number | null;
  from: string | null; // the account's name
  to: string | null;
  archived: boolean;
  launches: number;
  cardId: number | null; // the card this is the method of
  paysCard: string | null; // the card whose bill this method pays: it cannot be archived or deleted
  own: boolean; // the app's own (a card's method, the Transferência): read-only, no menu
  system: boolean; // the app's: a card's method (read-only there, archived with the card) or one that pays a card's bill
}

export interface MethodsPage {
  active: MethodRow[];
  archived: MethodRow[];
}

export async function getMethodsPage(db: Db, userId: UserId): Promise<MethodsPage> {
  const [rows, accountRows, counts, cardRows, paying] = await Promise.all([
    db.select().from(paymentMethods).where(ownedBy(paymentMethods.userId, userId)).orderBy(asc(paymentMethods.code)),
    db.select({ id: accounts.id, name: accounts.name }).from(accounts).where(ownedBy(accounts.userId, userId)),
    db.select({ code: transactions.paymentMethodCode, n: count() }).from(transactions).where(ownedBy(transactions.userId, userId)).groupBy(transactions.paymentMethodCode),
    db.select({ id: cards.id, code: cards.paymentMethodCode }).from(cards).where(ownedBy(cards.userId, userId)),
    payingMethodCodes(db, userId),
  ]);
  const name = (id: number | null) => accountRows.find((a) => a.id === id)?.name ?? null;
  const all = rows.map(
    (m): MethodRow => ({
      code: m.code,
      name: m.name,
      kind: m.kind,
      fromAccountId: m.fromAccountId,
      toAccountId: m.toAccountId,
      from: name(m.fromAccountId),
      to: name(m.toAccountId),
      archived: m.archivedAt !== null,
      launches: counts.find((c) => c.code === m.code)?.n ?? 0,
      cardId: cardRows.find((c) => c.code === m.code)?.id ?? null,
      paysCard: paying.get(m.code) ?? null,
      own: m.kind === "card" || m.code === TRANSFER_METHOD,
      system: m.kind === "card" || m.code === TRANSFER_METHOD || paying.has(m.code),
    }),
  );
  return { active: all.filter((m) => !m.archived), archived: all.filter((m) => m.archived && m.kind !== "card") }; // a card's method is archived with its card
}

/** The accounts the legs may use: real ones (not a card's), active. Returns the refusal when a leg is not. */
async function checkLegs(db: Db, userId: UserId, input: Pick<MethodInput, "fromAccountId" | "toAccountId">): Promise<Refusal | null> {
  for (const id of [input.fromAccountId, input.toAccountId]) {
    if (id === null) continue;
    const [account] = await db.select().from(accounts).where(and(eq(accounts.id, id), ownedBy(accounts.userId, userId)));
    if (!account) return fail("accountNotFound");
    if (account.type === "card") return fail("cardAccountNotUsable");
    if (account.archivedAt) return fail("accountArchived", { values: { account: account.name } });
  }
  return null; // T129: the two legs may have different currencies; each launch then carries both amounts
}

/** True when the two accounts have different currencies: a launch of the method then asks for two amounts. */
export async function legsDiffer(db: Db, userId: UserId, fromAccountId: number | null, toAccountId: number | null): Promise<boolean> {
  const ids = [fromAccountId, toAccountId].filter((id): id is number => id !== null);
  if (ids.length < 2) return false;
  const rows = await db.select({ currency: accounts.currency }).from(accounts).where(and(ownedBy(accounts.userId, userId), inArray(accounts.id, ids)));
  return new Set(rows.map((r) => r.currency)).size > 1;
}

const find = async (db: Db, userId: UserId, code: string) =>
  (await db.select().from(paymentMethods).where(and(eq(paymentMethods.code, code), ownedBy(paymentMethods.userId, userId))))[0];

const taken = async (db: Db, userId: UserId, name: string, exceptCode?: string) => {
  const rows = await db.select({ code: paymentMethods.code }).from(paymentMethods).where(and(ownedBy(paymentMethods.userId, userId), sql`lower(${paymentMethods.name}) = lower(${name})`));
  return rows.some((r) => r.code !== exceptCode);
};

export async function createMethod(db: Db, userId: UserId, input: MethodInput): Promise<Outcome> {
  if (!input.code) return fail("codeRequired", { field: "code" });
  if (await find(db, userId, input.code)) return fail("codeTaken", { values: { code: input.code }, field: "code" });
  if (await taken(db, userId, input.name)) return fail("methodNameTaken", { field: "name" });
  const bad = await checkLegs(db, userId, input);
  if (bad) return bad;
  await db.insert(paymentMethods).values({ userId, code: input.code, name: input.name, kind: input.kind, fromAccountId: input.fromAccountId, toAccountId: input.toAccountId });
  return { ok: true };
}

export interface LegChange {
  launches: number; // the launches that move other accounts after the change
  accounts: { id: number; name: string; currency: Currency; before: number; after: number }[]; // balances today, as they are and as they would be
}

/** What changing a method's legs does: how many launches move, and the balance of each account it touches before and after. */
export async function previewLegChange(db: Db, userId: UserId, code: string, fromAccountId: number | null, toAccountId: number | null, now = new Date()): Promise<LegChange | null> {
  const method = await find(db, userId, code);
  if (!method) return null;
  const [, end] = monthDates(now.getFullYear(), now.getMonth());
  const [{ launches }] = await db.select({ launches: count() }).from(transactions).where(and(eq(transactions.paymentMethodCode, code), ownedBy(transactions.userId, userId)));
  const ids = [...new Set([method.fromAccountId, method.toAccountId, fromAccountId, toAccountId].filter((x): x is number => x !== null))];
  const result: LegChange["accounts"] = [];
  for (const id of ids) {
    const [account] = await db.select().from(accounts).where(and(eq(accounts.id, id), ownedBy(accounts.userId, userId)));
    // What the method's launches add to this account from its opening date: money in, minus money out.
    const [{ sum, toSum }] = await db
      .select({
        sum: sql<number>`coalesce(sum(${transactions.amountCents}), 0)`.mapWith(Number),
        toSum: sql<number>`coalesce(sum(coalesce(${transactions.toAmountCents}, ${transactions.amountCents})), 0)`.mapWith(Number), // what reaches the to account (T129)
      })
      .from(transactions)
      .where(and(eq(transactions.paymentMethodCode, code), ownedBy(transactions.userId, userId), sql`${transactions.date} BETWEEN ${account.openingDate} AND ${end}`));
    const effect = (to: number | null, from: number | null) => (to === id ? toSum : 0) - (from === id ? sum : 0);
    const before = await balanceWith(db, id, account.openingBalanceCents, account.openingDate, now);
    result.push({ id, name: account.name, currency: account.currency, before, after: before - effect(method.toAccountId, method.fromAccountId) + effect(toAccountId, fromAccountId) });
  }
  const changed = method.fromAccountId !== fromAccountId || method.toAccountId !== toAccountId;
  return { launches: changed ? launches : 0, accounts: result.filter((a) => a.before !== a.after || changed) };
}

/**
 * Name, and the legs (the code and the type stay). A method with launches changes its accounts' balances,
 * so that needs `confirmed` (the page showed the preview first).
 */
export async function updateMethod(db: Db, userId: UserId, code: string, input: MethodInput, confirmed = false): Promise<Outcome> {
  const method = await find(db, userId, code);
  if (!method) return fail("methodNotFound");
  if (method.kind === "card") return fail("cardMethodNoEdit");
  if (method.code === TRANSFER_METHOD) return fail("transferIsApps");
  if (input.kind !== method.kind) return fail("kindFixed");
  if (await taken(db, userId, input.name, code)) return fail("methodNameTaken", { field: "name" });
  const bad = await checkLegs(db, userId, input);
  if (bad) return bad;
  const changed = method.fromAccountId !== input.fromAccountId || method.toAccountId !== input.toAccountId;
  if (changed) {
    const [{ n }] = await db.select({ n: count() }).from(transactions).where(and(eq(transactions.paymentMethodCode, code), ownedBy(transactions.userId, userId)));
    // Its launches have one amount or two: moving it between same and different currencies would leave them wrong.
    if (n > 0 && (await legsDiffer(db, userId, method.fromAccountId, method.toAccountId)) !== (await legsDiffer(db, userId, input.fromAccountId, input.toAccountId))) return fail("currencyPairFixed");
    if (n > 0 && !confirmed) return fail("confirmMoves", { values: { count: n } });
  }
  // T177: new legs move the method's old launches to other accounts, closed months included.
  return db.transaction(async (tx) => {
    await lockLedger(tx, userId);
    if (changed && (await touchesClosedMonth(tx, userId, await monthsOfLaunches(tx, userId, { methods: [code] })))) return fail("monthClosed");
    await tx.update(paymentMethods).set({ name: input.name, fromAccountId: input.fromAccountId, toAccountId: input.toAccountId }).where(and(eq(paymentMethods.code, code), ownedBy(paymentMethods.userId, userId)));
    return { ok: true };
  });
}

/** Deletes a method nothing refers to. Otherwise it has to be archived. */
export async function deleteMethod(db: Db, userId: UserId, code: string): Promise<Outcome> {
  const method = await find(db, userId, code);
  if (!method) return fail("methodNotFound");
  if (method.kind === "card" || method.code === TRANSFER_METHOD) return fail("methodIsApps");
  const paid = (await payingMethodCodes(db, userId)).get(code);
  if (paid) return fail("methodPaysBillNoDelete", { values: { card: paid } });
  const [{ n }] = await db.select({ n: count() }).from(transactions).where(and(eq(transactions.paymentMethodCode, code), ownedBy(transactions.userId, userId)));
  const [{ c }] = await db.select({ c: count() }).from(cards).where(and(eq(cards.paymentMethodCode, code), ownedBy(cards.userId, userId)));
  if (n > 0 || c > 0) return fail("methodHasMoves");
  await db.delete(paymentMethods).where(and(eq(paymentMethods.code, code), ownedBy(paymentMethods.userId, userId)));
  return { ok: true };
}

/** Archives: out of the pickers, old launches keep it. */
export async function archiveMethod(db: Db, userId: UserId, code: string): Promise<Outcome> {
  const method = await find(db, userId, code);
  if (!method) return fail("methodNotFound");
  if (method.kind === "card") return fail("cardMethodArchivesWithCard");
  if (method.code === TRANSFER_METHOD) return fail("transferIsApps");
  const paid = (await payingMethodCodes(db, userId)).get(code);
  if (paid) return fail("methodPaysBillNoArchive", { values: { card: paid } });
  if (method.archivedAt) return fail("methodAlreadyArchived");
  await db.update(paymentMethods).set({ archivedAt: new Date() }).where(and(eq(paymentMethods.code, code), ownedBy(paymentMethods.userId, userId)));
  return { ok: true };
}

/** Brings an archived method back, if the accounts it moves are active. */
export async function restoreMethod(db: Db, userId: UserId, code: string): Promise<Outcome> {
  const method = await find(db, userId, code);
  if (!method || !method.archivedAt) return fail("methodNotArchived");
  if (method.kind === "card") return fail("cardMethodNoRestore");
  const bad = await checkLegs(db, userId, method);
  if (bad) return { ...bad, then: "restoreAccountFirst" };
  await db.update(paymentMethods).set({ archivedAt: null }).where(and(eq(paymentMethods.code, code), ownedBy(paymentMethods.userId, userId)));
  return { ok: true };
}


const NAME_MAX = 40; // methodSchema's limit

/**
 * The two methods that fund an investment account from another account (T129): "Aporte <funding>" (from it to the
 * investment) and "Resgate <funding>" (back). A name already taken gets the investment's name after it.
 * `codes` are the two 2 to 3 letter codes (proposed when left out). Nothing is created unless both can be.
 */
export async function createFundingMethods(
  db: Db,
  userId: UserId,
  investmentId: number,
  fundingId: number,
  codes?: { aporte?: string; resgate?: string },
  investmentName?: string, // before the account exists: the name the form typed
): Promise<Outcome> {
  const [investment] = investmentId ? await db.select().from(accounts).where(and(eq(accounts.id, investmentId), ownedBy(accounts.userId, userId))) : [undefined];
  if (investmentId && (!investment || investment.type !== "investment")) return fail("accountNotFound");
  const [funding] = await db.select().from(accounts).where(and(eq(accounts.id, fundingId), ownedBy(accounts.userId, userId)));
  if (!funding) return fail("accountNotFound", { field: "fundedFrom" });
  if (funding.type === "card") return fail("cardAccountNotUsable", { field: "fundedFrom" });
  if (funding.archivedAt) return fail("accountArchived", { values: { account: funding.name }, field: "fundedFrom" });
  if (funding.id === investmentId) return fail("sameAccounts", { field: "fundedFrom" });
  const rows = await db.select({ code: paymentMethods.code }).from(paymentMethods).where(ownedBy(paymentMethods.userId, userId));
  const proposed = proposeFundingCodes(investment?.name ?? investmentName ?? "", rows.map((r) => r.code));
  const aporte = (codes?.aporte || proposed.aporte).toUpperCase();
  const resgate = (codes?.resgate || proposed.resgate).toUpperCase();
  for (const [field, code] of [["aporteCode", aporte], ["resgateCode", resgate]] as const) {
    if (!/^[A-Z]{2,3}$/.test(code)) return fail("codeFormat", { field });
    if (rows.some((r) => r.code === code)) return fail("codeTaken", { values: { code }, field });
  }
  if (aporte === resgate) return fail("codeTaken", { values: { code: resgate }, field: "resgateCode" });
  const label = investment?.name ?? investmentName ?? "";
  const nameFor = async (word: string) => {
    const plain = `${word} ${funding.name}`.slice(0, NAME_MAX);
    return (await taken(db, userId, plain)) ? `${word} ${funding.name} → ${label}`.slice(0, NAME_MAX) : plain;
  };
  const [aporteName, resgateName] = [await nameFor("Aporte"), await nameFor("Resgate")];
  if (aporteName === resgateName || (await taken(db, userId, aporteName)) || (await taken(db, userId, resgateName))) return fail("methodNameTaken", { field: "fundedFrom" });
  if (!investmentId) return { ok: true }; // a dry run: the account is not made yet
  await db.insert(paymentMethods).values([
    { userId, code: aporte, name: aporteName, kind: "transfer", fromAccountId: funding.id, toAccountId: investmentId },
    { userId, code: resgate, name: resgateName, kind: "transfer", fromAccountId: investmentId, toAccountId: funding.id },
  ]);
  return { ok: true };
}
