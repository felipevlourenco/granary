import { z } from "zod";
import { parseAmountCents } from "./transaction.schema";

/**
 * One budget value (Previsto) from the edit form. Only the amount is typed;
 * category, year and month come from the row. Negative values are allowed:
 * the real sheet plans one (a refund).
 */
export const budgetSchema = z
  .object({
    categoryId: z.coerce.number().int().positive(),
    year: z.coerce.number().int().min(2000).max(2100),
    month: z.coerce.number().int().min(1).max(12),
    amount: z.string().transform((text, ctx) => {
      const cents = parseAmountCents(text);
      if (cents === null) {
        ctx.addIssue({ code: "custom", message: "amountFormat" }); // a key of the "budget" messages
        return z.NEVER;
      }
      return cents;
    }),
  })
  .transform(({ amount, ...rest }) => ({ ...rest, amountCents: amount }));
