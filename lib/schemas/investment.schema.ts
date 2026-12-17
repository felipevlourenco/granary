import { z } from "zod";
import { isBrNumber, parseBrCents } from "../parsers/br-number";

// Unfilled cells are empty or "-"; both mean 0.
const cents = z
  .string()
  .refine((c) => c.trim() === "" || isBrNumber(c), "expected a pt-BR number like 1.234,56")
  .transform((c) => (c.trim() === "" ? 0 : parseBrCents(c)));

/** A "Saldo Ativo N" row: SALDO INICIAL, JAN–DEZ, TOTAL. */
export const assetBalanceSchema = z.object({
  initialCents: cents,
  monthlyBalancesCents: z.array(cents).length(12),
  totalCents: cents,
});
