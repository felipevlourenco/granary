import { z } from "zod";
import { isBrNumber, parseBrCents } from "../parsers/br-number";

const text = z.string().trim();
const cents = z.string().refine(isBrNumber, "expected a pt-BR number like 1.234,56").transform(parseBrCents);

export const balancesSchema = z.object({
  contaCorrente: cents,
  contaConjunta: cents,
  cartaoCredito: cents,
  investimento: cents,
});

export const transactionRowSchema = z.object({
  group: text.min(1),
  subgroup: text.min(1),
  code: text.regex(/^[A-Z]+\d+$/, "expected an account code like A1"),
  date: text
    .regex(/^\d{2}\/\d{2}\/\d{4}$/, "expected a DD/MM/YYYY date")
    .transform((d) => d.split("/").reverse().join("-")),
  description: text,
  amountCents: cents,
  paymentMethod: text.min(1),
  balancesCents: balancesSchema,
});
