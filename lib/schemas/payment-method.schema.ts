import { z } from "zod";

export const USER_METHOD_KINDS = ["spend", "income", "transfer"] as const; // "card" is made with a card (T61), never chosen

const id = z.coerce.number().int().positive().optional().catch(undefined);

/**
 * A payment method from the form: its type decides the legs. A spend takes from one account, an income
 * puts into one, a transfer does both, between two different accounts. The code is asked only at creation.
 * A message is a key of "setupErrors" (messages/*.json).
 */
export const methodSchema = z
  .object({
    code: z
      .string()
      .trim()
      .regex(/^[A-Za-z]{2,3}$/, "codeFormat")
      .transform((c) => c.toUpperCase())
      .optional(),
    name: z.string().trim().min(1, "nameRequired").max(40, "max40"),
    kind: z.enum(USER_METHOD_KINDS, "kindRequired"),
    fromAccountId: id,
    toAccountId: id,
  })
  .superRefine((v, ctx) => {
    const need = (field: "fromAccountId" | "toAccountId", message: string) => ctx.addIssue({ code: "custom", path: [field], message });
    if (v.kind !== "income" && !v.fromAccountId) need("fromAccountId", "fromRequired");
    if (v.kind !== "spend" && !v.toAccountId) need("toAccountId", "toRequired");
    if (v.kind === "transfer" && v.fromAccountId && v.fromAccountId === v.toAccountId) need("toAccountId", "sameAccounts");
  })
  .transform((v) => ({
    ...v,
    fromAccountId: v.kind === "income" ? null : (v.fromAccountId ?? null),
    toAccountId: v.kind === "spend" ? null : (v.toAccountId ?? null),
  }));

export type MethodInput = z.output<typeof methodSchema>;

/** The method of a Transferência launch (T65): it has no legs, each launch names its two accounts. */
export const TRANSFER_METHOD = "TR";

/**
 * A new card: its name, the code of its payment method, the month of its first bill, and the method
 * its bills are paid with. A message is a key of "cardErrors" (messages/*.json).
 */
export const cardSchema = z.object({
  name: z.string().trim().min(1, "nameRequired").max(40, "nameTooLong"),
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{2,3}$/, "codeFormat")
    .transform((c) => c.toUpperCase()),
  firstMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "firstMonth"),
  paysWith: z.string().trim().min(1, "paysWithRequired"),
});
