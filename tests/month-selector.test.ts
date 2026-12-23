import { NextIntlClientProvider } from "next-intl";
import { type ComponentProps, createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ usePathname: () => "/transactions", useRouter: () => ({ push: () => {} }) }));
// Tintora ships a .css import Node cannot load. This Select prints every option's label as children, as the real one does (1.21.0);
// the Chip is a button that is pressed when `selected`.
vi.mock("tintora", () => ({
  Select: ({ options }: { options: { value: string; label: ReactNode }[] }) =>
    createElement("ul", null, options.map((o) => createElement("li", { key: o.value }, o.label))),
  Chip: ({ selected, children }: { selected?: boolean; children: ReactNode }) => createElement("button", { type: "button", "aria-pressed": selected }, children),
  Button: ({ children, ...rest }: { children: ReactNode }) => createElement("button", { type: "button", ...rest }, children),
}));

import { MonthChips, MonthSelector, TypeChips, YearNav } from "../components/month-selector";
import { countByType, parseTransactionType } from "../lib/domain/transaction-type";
import messages from "../messages/pt-BR.json";

const intl = { locale: "pt-BR", messages, timeZone: "UTC" } as unknown as ComponentProps<typeof NextIntlClientProvider>; // children go as an argument
const render = (showClosedMonthText: boolean) =>
  renderToStaticMarkup(createElement(NextIntlClientProvider, intl, createElement(MonthSelector, { month: "jan", available: ["jan", "fev"], closedMonths: [1], showClosedMonthText })));
const option = (html: string, name: string) => html.match(new RegExp(`<li>(<span>)?${name}.*?</li>`))?.[0] ?? "";

// T174: closed months show an inline SVG padlock, not the 🔒 emoji, and the closed state is still read once.
describe("the month selector's closed months", () => {
  it("shows the padlock and the words, with no hidden copy, where the words are on", () => {
    const closed = option(render(true), "Janeiro");
    expect(closed).toMatch(/<svg[^>]*aria-hidden="true"/);
    expect(closed.match(/Mês fechado/g)).toHaveLength(1);
    expect(closed).not.toContain("visually-hidden");
    expect(closed).not.toContain("🔒");
  });

  it("names the state in hidden text, once, where the words are off (Lançamentos)", () => {
    const closed = option(render(false), "Janeiro");
    expect(closed).toMatch(/<svg[^>]*aria-hidden="true"/);
    expect(closed.match(/Mês fechado/g)).toHaveLength(2); // the tooltip and the hidden span: one announcement
    expect(closed).toContain('<span class="visually-hidden">Mês fechado</span>');
  });

  it("leaves an open month as plain text", () => {
    for (const on of [true, false]) expect(option(render(on), "Fevereiro")).toBe("<li>Fevereiro</li>");
  });
});

// BU-V11: the phone's month row.
describe("the phone's month chips", () => {
  const chips = (closedMonths: number[] = [10]) =>
    renderToStaticMarkup(createElement(NextIntlClientProvider, intl, createElement(MonthChips, { month: "out", closedMonths, keep: { year: "2026" } })));
  const buttons = (html: string) => html.match(/<button.*?<\/button>/g) ?? [];

  it("is a group named Mês with twelve chips, only the current month pressed", () => {
    const html = chips();
    expect(html).toContain('role="group" aria-label="Mês"');
    expect(buttons(html)).toHaveLength(12);
    expect(buttons(html).filter((b) => b.includes('aria-pressed="true"'))).toHaveLength(1);
    expect(buttons(html).find((b) => b.includes('aria-pressed="true"'))).toContain(">Out<");
  });

  it("shows three letters and reads the whole month", () => {
    const [jan] = buttons(chips());
    expect(jan).toContain('<span aria-hidden="true">Jan</span>');
    expect(jan).toContain('<span class="visually-hidden">Janeiro</span>');
  });

  it("gives a closed month the padlock and its hidden words, once; an open one has neither", () => {
    const [jan, , , , , , , , , out] = buttons(chips());
    expect(out).toMatch(/<svg[^>]*aria-hidden="true"/);
    expect(out.match(/<span class="visually-hidden">Mês fechado<\/span>/g)).toHaveLength(1);
    expect(jan).not.toContain("<svg");
    expect(jan).not.toContain("Mês fechado");
  });
});

// TX-V05: the list's kind filter.
describe("the type filter", () => {
  const counts = { income: 2, expense: 9, transfer: 0 };
  const chips = (type: "income" | "expense" | "transfer" | "") =>
    renderToStaticMarkup(createElement(NextIntlClientProvider, intl, createElement(TypeChips, { type, counts, keep: { year: "2026", month: "out" } })));
  const buttons = (html: string) => (html.match(/<button.*?<\/button>/g) ?? []).map((b) => b.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim());
  const pressed = (html: string) => (html.match(/<button[^>]*aria-pressed="true".*?<\/button>/g) ?? []).map((b) => b.replace(/<[^>]+>/g, ""));

  it("is a group named Tipo with the four choices, each name ending in its count (all = their sum)", () => {
    const html = chips("");
    expect(html).toContain('role="group" aria-label="Tipo"');
    expect(buttons(html)).toEqual(["Todos 11", "Receitas 2", "Despesas 9", "Transferências 0"]);
  });

  it("presses Todos with no type, and only the picked kind otherwise", () => {
    expect(pressed(chips(""))).toEqual(["Todos 11"]);
    expect(pressed(chips("expense"))).toEqual(["Despesas 9"]);
    expect(pressed(chips("transfer"))).toEqual(["Transferências 0"]);
  });

  it("reads ?type= as a kind, and anything else as all", () => {
    expect(["income", "expense", "transfer"].map(parseTransactionType)).toEqual(["income", "expense", "transfer"]);
    for (const bad of ["abc", "", "EXPENSE", ["income", "expense"], undefined]) expect(parseTransactionType(bad)).toBeUndefined();
  });

  it("counts a row's kind, none for a kind with no rows", () => {
    expect(countByType([{ kind: "income" }, { kind: "expense" }, { kind: "expense" }])).toEqual({ income: 1, expense: 2, transfer: 0 });
    expect(countByType([])).toEqual({ income: 0, expense: 0, transfer: 0 });
  });
});

// BU-V02: the Budget's year arrows.
describe("the year arrows", () => {
  // children go as an argument
  const nav = (year: number) =>
    renderToStaticMarkup(
      createElement(NextIntlClientProvider, intl, createElement(YearNav, { year, years: [2025, 2026, 2027], keep: { month: "jan" } } as unknown as ComponentProps<typeof YearNav>, createElement("i"))),
    );
  const arrows = (html: string) => html.match(/<button.*?<\/button>/g) ?? [];

  it("names both arrows and puts the select between them", () => {
    const html = nav(2026);
    expect(html).toMatch(/aria-label="Ano anterior".*<i><\/i>.*aria-label="Próximo ano"/);
    expect(arrows(html).some((b) => b.includes("disabled"))).toBe(false);
  });

  it("disables previous on the first year and next on the last", () => {
    expect(arrows(nav(2025))[0]).toContain("disabled");
    expect(arrows(nav(2025))[1]).not.toContain("disabled");
    expect(arrows(nav(2027))[0]).not.toContain("disabled");
    expect(arrows(nav(2027))[1]).toContain("disabled");
  });
});
