"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { requireUser } from "../../lib/auth";
import { getDb } from "../../lib/db/client";
import { archiveAccount, balanceWith, createAccount, deleteAccount, findAccount, reorderAccounts, restoreAccount, updateAccount } from "../../lib/domain/accounts";
import {
  archiveCategory, createCategory, deleteCategory, deleteGroup, mergeCategory, moveCategory, renameCategory, renameGroup, reorderCategories, restoreCategory, setCategoryKind, setPaidOnce,
} from "../../lib/domain/categories";
import { archiveCard, createCard, restoreCard } from "../../lib/domain/cards";
import { archiveMethod, createFundingMethods, createMethod, deleteMethod, previewLegChange, restoreMethod, updateMethod } from "../../lib/domain/payment-methods";
import { accountSchema } from "../../lib/schemas/account.schema";
import { cardSchema, methodSchema } from "../../lib/schemas/payment-method.schema";
import { categoryNameSchema, categorySchema, groupNameSchema } from "../../lib/schemas/category.schema";
import type { Outcome, Refusal } from "../../lib/domain/refusal";
import { fieldErrors } from "../../lib/schemas/transaction.schema";
import type { Currency } from "../../lib/currency";

export interface CadastroState {
  ok: boolean;
  error?: string; // not tied to a field
  createdAccount?: { id: number; name: string; currency: Currency }; // an account just made: the method form selects it
  created?: { id: number; name: string; group: string; groupId: number }; // a category just made: the pickers select it
  fields?: Partial<Record<"name" | "type" | "opening" | "openingDate" | "kind" | "groupId" | "newGroup" | "code" | "fromAccountId" | "toAccountId" | "firstMonth" | "paysWith" | "bankSite" | "fundedFrom" | "aporteCode" | "resgateCode" | "expectedRate", string>>;
}

function db() {
  const db = getDb();
  if (!db) throw new Error("The local profile is unavailable");
  return db;
}

const done = (): CadastroState => {
  revalidatePath("/", "layout"); // the dashboard's tiles follow
  return { ok: true };
};

type Messages = "setupErrors" | "cardErrors";

/** A refusal in the person's language. */
async function say({ error, values, then }: Refusal, namespace: Messages = "setupErrors"): Promise<string> {
  const t = await getTranslations(namespace);
  return [t(error, values), then && t(then)].filter(Boolean).join(" ");
}

/** A refusal as the form shows it: under its field, or above the form. */
async function refused(result: Refusal, namespace?: Messages): Promise<CadastroState> {
  const text = await say(result, namespace);
  return { ok: false, ...(result.field ? { fields: { [result.field]: text } } : { error: text }) };
}

/** The schema's messages (keys), translated field by field. */
async function invalid<F extends string>(error: Parameters<typeof fieldErrors>[0], namespace: Messages = "setupErrors"): Promise<CadastroState> {
  const t = await getTranslations(namespace);
  return { ok: false, fields: Object.fromEntries(Object.entries(fieldErrors<F>(error)).map(([field, key]) => [field, t(key as string)])) };
}

const outcome = async (result: Outcome, namespace?: Messages): Promise<CadastroState> => (result.ok ? done() : { ok: false, error: await say(result, namespace) });

/** Creates an account (no `id` in the form) or edits one (`id`). */
export async function saveAccount(_: CadastroState, formData: FormData): Promise<CadastroState> {
  const userId = await requireUser();
  const parsed = accountSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return invalid(parsed.error);
  const id = Number(formData.get("id"));
  const { fundedFrom, aporteCode, resgateCode, ...account } = parsed.data;
  const funding = !id && account.type === "investment" && fundedFrom ? { fundedFrom, codes: { aporte: aporteCode, resgate: resgateCode } } : null;
  // T129: a dry run first, so a bad code does not leave the account made and the methods not.
  if (funding) {
    const dry = await createFundingMethods(db(), userId, 0, funding.fundedFrom, funding.codes, account.name);
    if (!dry.ok) return refused(dry);
  }
  const result = id ? await updateAccount(db(), userId, id, account) : await createAccount(db(), userId, account);
  if (!result.ok) return refused(result);
  if (funding && "id" in result && typeof result.id === "number") {
    const made = await createFundingMethods(db(), userId, result.id, funding.fundedFrom, funding.codes);
    if (!made.ok) return refused(made);
  }
  return "id" in result && typeof result.id === "number" ? { ...done(), createdAccount: { id: result.id, name: parsed.data.name, currency: parsed.data.currency ?? "EUR" } } : done();
}

/** The balance an edited account would have: the form's "before and after". null when the fields are not valid yet. */
export async function previewAccountBalance(id: number, opening: string, openingDate: string): Promise<number | null> {
  const userId = await requireUser();
  const parsed = accountSchema.safeParse({ name: "x", type: "account", opening, openingDate });
  if (!parsed.success || !(await findAccount(db(), userId, id))) return null;
  return balanceWith(db(), id, parsed.data.openingBalanceCents, parsed.data.openingDate);
}

/** "Create funding methods" in an investment account's menu (T129). */
export async function createFundingAction(accountId: number, fundingId: number, aporte: string, resgate: string): Promise<CadastroState> {
  const userId = await requireUser();
  const result = await createFundingMethods(db(), userId, accountId, fundingId, { aporte, resgate });
  return result.ok ? done() : refused(result);
}

export async function moveAccounts(ids: number[]): Promise<CadastroState> {
  const userId = await requireUser();
  const result = await reorderAccounts(db(), userId, ids);
  return outcome(result);
}

export async function removeAccount(id: number): Promise<CadastroState> {
  const userId = await requireUser();
  const result = await deleteAccount(db(), userId, id);
  return outcome(result);
}

/** `moveTo` set: the account's methods point at that account; otherwise they are archived with it. */
export async function archiveAccountAction(id: number, moveTo: number | null): Promise<CadastroState> {
  const userId = await requireUser();
  const result = await archiveAccount(db(), userId, id, moveTo === null ? { archive: true } : { moveTo });
  return outcome(result);
}

export async function restoreAccountAction(id: number): Promise<CadastroState> {
  const userId = await requireUser();
  const result = await restoreAccount(db(), userId, id);
  return outcome(result);
}

/** Creates a category (no `id` in the form) or edits one (`id`): its name, then its type or group. */
export async function saveCategory(_: CadastroState, formData: FormData): Promise<CadastroState> {
  const userId = await requireUser();
  const id = Number(formData.get("id"));
  const form = Object.fromEntries(formData);
  if (!id) {
    const parsed = categorySchema.safeParse({ ...form, groupId: form.groupId === "__new" ? undefined : form.groupId });
    if (!parsed.success) return invalid(parsed.error);
    const result = await createCategory(db(), userId, parsed.data);
    if (!result.ok) return refused(result);
    return { ...done(), created: { id: result.id, name: result.name, group: result.group, groupId: result.groupId } };
  }
  // Editing: a name always; the app's own categories have no type or group in the form.
  const name = categoryNameSchema.safeParse(form.name);
  if (!name.success) return { ok: false, fields: { name: await say({ ok: false, error: name.error.issues[0].message }) } };
  const renamed = await renameCategory(db(), userId, id, name.data);
  if (!renamed.ok) return { ok: false, fields: { name: await say(renamed) } };
  const kind = form.kind === "income" || form.kind === "expense" ? form.kind : null;
  const groupId = Number(form.groupId) || undefined;
  if (kind) {
    const changed = await setCategoryKind(db(), userId, id, kind, groupId);
    if (!changed.ok) return refused(changed);
    if (kind === "expense" && groupId) {
      const moved = await moveCategory(db(), userId, id, groupId);
      if (!moved.ok) return refused(moved);
    }
  }
  // A locked expense category can still change its payment frequency.
  if (form.paidOnce === "true" || form.paidOnce === "false") {
    await setPaidOnce(db(), userId, id, form.paidOnce === "true");
  }
  return done();
}

export async function renameCategoryAction(id: number, name: string): Promise<CadastroState> {
  const userId = await requireUser();
  const parsed = categoryNameSchema.safeParse(name);
  if (!parsed.success) return { ok: false, error: await say({ ok: false, error: parsed.error.issues[0].message }) };
  return outcome(await renameCategory(db(), userId, id, parsed.data));
}

export async function renameGroupAction(id: number, name: string): Promise<CadastroState> {
  const userId = await requireUser();
  const parsed = groupNameSchema.safeParse(name);
  if (!parsed.success) return { ok: false, error: await say({ ok: false, error: parsed.error.issues[0].message }) };
  return outcome(await renameGroup(db(), userId, id, parsed.data));
}

export async function moveCategories(groupId: number, ids: number[]): Promise<CadastroState> {
  const userId = await requireUser();
  return outcome(await reorderCategories(db(), userId, groupId, ids));
}

export async function removeCategory(id: number): Promise<CadastroState> {
  const userId = await requireUser();
  return outcome(await deleteCategory(db(), userId, id));
}

export async function archiveCategoryAction(id: number): Promise<CadastroState> {
  const userId = await requireUser();
  return outcome(await archiveCategory(db(), userId, id));
}

export async function mergeCategoryAction(sourceId: number, targetId: number): Promise<CadastroState> {
  const userId = await requireUser();
  return outcome(await mergeCategory(db(), userId, sourceId, targetId));
}

export async function restoreCategoryAction(id: number): Promise<CadastroState> {
  const userId = await requireUser();
  return outcome(await restoreCategory(db(), userId, id));
}

export async function removeGroup(id: number): Promise<CadastroState> {
  const userId = await requireUser();
  return outcome(await deleteGroup(db(), userId, id));
}

/** Creates a payment method, or (with `original` = its code) edits one. `confirmed` accepts a change of accounts on a used method. */
export async function saveMethod(_: CadastroState, formData: FormData): Promise<CadastroState> {
  const userId = await requireUser();
  const original = String(formData.get("original") ?? "");
  const form = Object.fromEntries(formData);
  const parsed = methodSchema.safeParse(original ? { ...form, code: original } : form);
  if (!parsed.success) return invalid(parsed.error);
  const result = original ? await updateMethod(db(), userId, original, parsed.data, form.confirmed === "1") : await createMethod(db(), userId, parsed.data);
  if (!result.ok) return refused(result);
  return done();
}

/** The form's confirmation: the launches and balances a change of accounts would move. */
export async function previewMethodChange(code: string, fromAccountId: number | null, toAccountId: number | null) {
  const userId = await requireUser();
  return previewLegChange(db(), userId, code, fromAccountId, toAccountId);
}

export async function removeMethod(code: string): Promise<CadastroState> {
  const userId = await requireUser();
  return outcome(await deleteMethod(db(), userId, code));
}

export async function archiveMethodAction(code: string): Promise<CadastroState> {
  const userId = await requireUser();
  return outcome(await archiveMethod(db(), userId, code));
}

export async function restoreMethodAction(code: string): Promise<CadastroState> {
  const userId = await requireUser();
  return outcome(await restoreMethod(db(), userId, code));
}

/** A new card, with its method and its account. */
export async function saveCard(_: CadastroState, formData: FormData): Promise<CadastroState> {
  const userId = await requireUser();
  const parsed = cardSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return invalid(parsed.error, "cardErrors");
  const result = await createCard(db(), userId, parsed.data);
  if (!result.ok) return refused(result, "cardErrors");
  revalidatePath("/", "layout"); // the Cartões page and the pickers follow
  return { ok: true };
}

export async function archiveCardAction(cardId: number): Promise<CadastroState> {
  const userId = await requireUser();
  return outcome(await archiveCard(db(), userId, cardId), "cardErrors");
}

export async function restoreCardAction(cardId: number): Promise<CadastroState> {
  const userId = await requireUser();
  return outcome(await restoreCard(db(), userId, cardId), "cardErrors");
}
