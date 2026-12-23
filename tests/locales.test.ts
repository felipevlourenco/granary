import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import { isLocale, pickLocale } from "../i18n/locales";
import en from "../messages/en.json";
import ptBR from "../messages/pt-BR.json";

// The messages are two files with the same keys: a key in one and not the other reads as a raw key on screen.
const keys = (o: object, prefix = ""): string[] =>
  Object.entries(o).flatMap(([k, v]) => (typeof v === "object" ? keys(v, `${prefix}${k}.`) : [`${prefix}${k}`]));

describe("pickLocale", () => {
  it("takes the first supported language of the header", () => {
    expect(pickLocale("en-GB,en;q=0.9,pt;q=0.8")).toBe("en");
    expect(pickLocale("pt-PT,pt;q=0.9")).toBe("pt-BR");
    expect(pickLocale("fr-FR,fr;q=0.9,en;q=0.5")).toBe("en"); // the first one we have
  });
  it("falls back to Português", () => {
    expect(pickLocale("fr-FR,de;q=0.9")).toBe("pt-BR");
    expect(pickLocale("")).toBe("pt-BR");
    expect(pickLocale(null)).toBe("pt-BR");
  });
  it("knows the two languages", () => {
    expect([isLocale("en"), isLocale("pt-BR"), isLocale("fr"), isLocale(null)]).toEqual([true, true, false, false]);
  });
});

describe("messages", () => {
  it("have the same keys in both languages, none empty", () => {
    expect(keys(en).sort()).toEqual(keys(ptBR).sort());
    for (const file of [en, ptBR]) expect(JSON.stringify(file)).not.toContain('""');
  });
});

describe("plurals", () => {
  it("in Português use =1, never `one`: there `one` also takes zero (\"0 lançamento\")", () => {
    expect(JSON.stringify(ptBR)).not.toMatch(/(plural,|\}) one \{/);
  });

  it("agree the adjective after the noun, not only the noun", () => {
    const t = createTranslator({ locale: "pt-BR", messages: ptBR, namespace: "documents.planned" });
    expect(t("count", { count: 1, cell: "Gás" })).toBe("1 fatura prevista em Gás");
    expect(t("count", { count: 2, cell: "Gás" })).toBe("2 faturas previstas em Gás");
  });
});
