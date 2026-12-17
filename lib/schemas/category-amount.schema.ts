import { z } from "zod";
import { isBrNumber, parseBrCents } from "../parsers/br-number";

// previsto.csv leaves unplanned cells empty; real.csv writes "-". Both mean 0.
const cents = z
  .string()
  .refine((c) => c.trim() === "" || isBrNumber(c), "expected a pt-BR number like 1.234,56")
  .transform((c) => (c.trim() === "" ? 0 : parseBrCents(c)));

/** Columns 2–13 are Jan–Dez, column 14 is the Total. */
export const categoryValuesSchema = z.object({
  monthlyCents: z.array(cents).length(12),
  totalCents: cents,
});
