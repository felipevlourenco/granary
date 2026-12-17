import { z } from "zod";
import { TRANSFER_METHOD } from "./payment-method.schema";

// "1.234,56", "1234,5", "54", "-34,34" (optionally with "€"), at most 2 decimals; or the English "1,234.56" and
// "12.5". The English form must have its decimals, so no text reads two ways ("1,234" is still refused).
const AMOUNT = /^([-−]?)\s*€?\s*(?:((?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{1,2})?)|((?:\d{1,3}(?:,\d{3})+|\d+)\.\d{1,2}))$/;

/** The largest amount in cents any column holds (they are int4): a bigger one is not an amount (T180). */
export const MAX_CENTS = 2_000_000_000;

/** A typed amount in integer cents (negative with a leading "-"), or null when it isn't one or is too large. */
export function parseAmountCents(text: string): number | null {
  const match = AMOUNT.exec(text.trim());
  if (!match) return null;
  const [int, dec = ""] = match[2] ? match[2].replace(/\./g, "").split(",") : match[3].replace(/,/g, "").split(".");
  const cents = Number(int) * 100 + Number(dec.padEnd(2, "0"));
  return cents > MAX_CENTS ? null : match[1] ? -cents : cents;
}

/**
 * Each field of a transaction as typed (text, as FormData sends it): the form and inline editing both use these rules.
 * A message is a key of "transactionErrors" (messages/*.json): whoever shows it translates it.
 */
export const transactionFields = z.object({
  date: z.iso.date("date"),
  description: z.string("description").trim().min(1, "description").max(120, "descriptionMax"),
  amount: z.string("amount").transform((text, ctx) => {
    const cents = parseAmountCents(text);
    if (cents === null || cents === 0) { // negative = a card refund; the database refuses it on other methods
      ctx.addIssue({ code: "custom", message: "amount" });
      return z.NEVER;
    }
    return cents;
  }),
  // T129: what arrives, on a transfer between accounts of different currencies. Positive.
  toAmount: z.string("toAmount").transform((text, ctx) => {
    const cents = parseAmountCents(text);
    if (cents === null || cents <= 0) {
      ctx.addIssue({ code: "custom", message: "toAmount" });
      return z.NEVER;
    }
    return cents;
  }),
  categoryId: z.coerce.number("category").int("category").positive("category"),
  paymentMethodCode: z.string("method").min(1, "method"),
  // Absent = keep (1 on a new transaction); more than 1 only on a card, which the database checks.
  installments: z.coerce
    .number("installments")
    .refine((n) => Number.isInteger(n) && n >= 1 && n <= 48, "installments")
    .optional(),
});

const optionalId = (message: string) =>
  z.preprocess((v) => (v === "" ? undefined : v), z.coerce.number({ error: message }).int().positive(message).optional());

/**
 * The transaction form, validated on the client and again on the server; the amount comes out in cents.
 * A Transferência (method TR, T65) names the two accounts instead of a category; any other launch names a category.
 */
export const transactionSchema = transactionFields
  .extend({
    categoryId: optionalId("category"),
    fromAccountId: optionalId("fromAccount"),
    toAccountId: optionalId("toAccount"),
    toAmount: z.string().optional().transform((text, ctx) => {
      if (text === undefined || text.trim() === "") return undefined;
      const cents = parseAmountCents(text);
      if (cents === null || cents <= 0) {
        ctx.addIssue({ code: "custom", message: "toAmount" });
        return z.NEVER;
      }
      return cents;
    }),
  })
  // Each rule runs even when another field is invalid (`when`), so every field gets its message at once.
  .refine((v) => v.paymentMethodCode === TRANSFER_METHOD || v.categoryId !== undefined, { path: ["categoryId"], message: "category", when: () => true })
  .refine((v) => v.paymentMethodCode !== TRANSFER_METHOD || v.fromAccountId !== undefined, { path: ["fromAccountId"], message: "fromAccount", when: () => true })
  .refine((v) => v.paymentMethodCode !== TRANSFER_METHOD || v.toAccountId !== undefined, { path: ["toAccountId"], message: "toAccount", when: () => true })
  .refine((v) => v.paymentMethodCode !== TRANSFER_METHOD || v.fromAccountId === undefined || v.fromAccountId !== v.toAccountId, { path: ["toAccountId"], message: "sameAccounts", when: () => true })
  .refine((v) => v.paymentMethodCode !== TRANSFER_METHOD || typeof v.amount !== "number" || v.amount > 0, { path: ["amount"], message: "transferNegative", when: () => true })
  .refine((v) => v.paymentMethodCode !== TRANSFER_METHOD || v.installments === undefined || v.installments === 1, { path: ["installments"], message: "transferInstallments", when: () => true })
  .transform(({ amount, fromAccountId, toAccountId, toAmount, ...rest }) => {
    const transfer = rest.paymentMethodCode === TRANSFER_METHOD;
    return { ...rest, amountCents: amount, toAmountCents: toAmount ?? null, fromAccountId: transfer ? (fromAccountId ?? null) : null, toAccountId: transfer ? (toAccountId ?? null) : null };
  });

export type TransactionField = keyof z.input<typeof transactionFields>; // what inline editing changes
export type FieldErrors = Partial<Record<TransactionField | "fromAccountId" | "toAccountId", string>>;

/** The first message per field. */
export function fieldErrors<F extends string = TransactionField | "fromAccountId" | "toAccountId">(error: z.ZodError): Partial<Record<F, string>> {
  const all: Record<string, string[] | undefined> = z.flattenError(error).fieldErrors;
  return Object.fromEntries(Object.entries(all).map(([field, messages]) => [field, messages?.[0]])) as Partial<Record<F, string>>;
}

/** The field errors in words: each message is a key `t` knows. */
export function translateErrors<F extends string>(errors: Partial<Record<F, string>>, t: (key: string) => string): Partial<Record<F, string>> {
  return Object.fromEntries(Object.entries<string | undefined>(errors).map(([field, key]) => [field, key && t(key)])) as Partial<Record<F, string>>;
}
