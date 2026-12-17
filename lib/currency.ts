/** The currencies an account can be in (T97). One per account; nothing is converted or added across them. */
export const CURRENCIES = ["EUR", "BRL", "USD"] as const;
export type Currency = (typeof CURRENCIES)[number];
export const DEFAULT_CURRENCY: Currency = "EUR";

export const isCurrency = (value: unknown): value is Currency => CURRENCIES.includes(value as Currency);

/** The symbol before an amount ("€", "R$", "US$"), and the name the account form shows. */
export const CURRENCY_SYMBOL: Record<Currency, string> = { EUR: "€", BRL: "R$", USD: "US$" };
export const CURRENCY_NAME: Record<Currency, string> = { EUR: "Euro (€)", BRL: "Real (R$)", USD: "Dólar (US$)" };

/** Outside the Orçamento: in another currency, or only tracked (T98). Such an account has its own view. */
export const outsideBudget = (account: { currency: Currency; trackingOnly: boolean }) => account.currency !== DEFAULT_CURRENCY || account.trackingOnly;
