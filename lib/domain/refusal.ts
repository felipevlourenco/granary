/** Why a write was refused. `error` and `then` (a second sentence) are message keys: whoever shows them translates. */
export interface Refusal {
  ok: false;
  error: string;
  values?: Record<string, string | number>;
  field?: "name" | "code" | "bankSite" | "fundedFrom" | "aporteCode" | "resgateCode"; // the form field it goes under
  then?: string;
}

export type Outcome = { ok: true } | Refusal;

export const fail = (error: string, extra?: Omit<Refusal, "ok" | "error">): Refusal => ({ ok: false, error, ...extra });
