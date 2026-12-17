import { z } from "zod";
import { CURRENCIES } from "../currency";
import { GLYPH_KEYS } from "../glyphs";
import { parseAmountCents } from "./transaction.schema";

export const USER_ACCOUNT_TYPES = ["account", "cash", "investment"] as const; // "card" is made with a card, never chosen

/**
 * An account from the form: a name, a type, a currency, and the opening balance (may be negative: an
 * overdraft) at a date. A message is a key of "setupErrors" (messages/*.json).
 */
export const accountSchema = z
  .object({
    name: z.string().trim().min(1, "nameRequired").max(40, "max40"),
    type: z.enum(USER_ACCOUNT_TYPES, "kindRequired"),
    currency: z.enum(CURRENCIES, "currencyRequired").optional(), // left out when editing: an account keeps its currency
    trackingOnly: z.enum(["true", "false"]).transform((v) => v === "true").optional(), // the form's switch; left out, it stays as it is
    opening: z.string().transform((text, ctx) => {
      const cents = parseAmountCents(text.trim() === "" ? "0" : text);
      if (cents === null) {
        ctx.addIssue({ code: "custom", message: "openingFormat" });
        return z.NEVER;
      }
      return cents;
    }),
    openingDate: z.iso.date("dateInvalid"),
    // T129: an investment account made with the two methods that fund it from this account (its codes proposed when left out).
    fundedFrom: z.preprocess((v) => (v === "" ? undefined : v), z.coerce.number().int().positive().optional()),
    aporteCode: z.string().trim().optional(),
    resgateCode: z.string().trim().optional(),
    // T131: the yearly return expected of an investment account, in % (0 to 100, two decimals). "" removes it; left out it stays.
    expectedRate: z
      .string()
      .transform((text, ctx) => {
        const value = text.trim().replace(",", ".");
        if (value === "") return null;
        if (/^\d{1,3}(\.\d{1,2})?$/.test(value) && Number(value) <= 100) return value;
        ctx.addIssue({ code: "custom", message: "expectedRate" });
        return z.NEVER;
      })
      .optional(),
    glyph: z.union([z.enum(GLYPH_KEYS), z.literal("")]).optional(), // "" removes it; left out it stays as it is
    // Kept as the host ("https://www.ing.nl/x" → "www.ing.nl"); "" removes it, left out it stays as it is.
    bankSite: z
      .string()
      .transform((text, ctx) => {
        const value = text.trim();
        if (value === "") return "";
        const host = URL.parse(value.includes("://") ? value : `https://${value}`)?.hostname;
        if (host?.includes(".") && host.length <= 100) return host;
        ctx.addIssue({ code: "custom", message: "bankSiteFormat" });
        return z.NEVER;
      })
      .optional(),
  })
  .transform(({ opening, ...rest }) => ({ ...rest, openingBalanceCents: opening }));

export type AccountInput = z.output<typeof accountSchema>;
