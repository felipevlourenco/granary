import { describe, expect, it } from "vitest";
import { categoriesFor, methodsFor, pickableCategories, pickedAfterSwitch } from "../lib/domain/transaction-type";
import type { CategoryOption, MethodOption } from "../lib/domain/transactions";

const category = (value: string, kind: CategoryOption["kind"], archived = false): CategoryOption => ({ value, label: value, group: "G", groupId: 1, subgroup: value, kind, archived });
const method = (value: string, kind: MethodOption["kind"], retired = false): MethodOption => ({ value, label: value, name: value, kind, currency: null, toCurrency: null, from: null, to: null, startsOn: null, retired });

const categories = [category("1", "expense"), category("2", "income"), category("3", "transfer"), category("4", "expense", true)];
const methods = [method("DB", "spend"), method("CC", "card"), method("PIX", "income"), method("SQ", "transfer"), method("IV", "transfer"), method("TR", "transfer"), method("OLD", "spend", true)];
const codes = (list: { value: string }[]) => list.map((o) => o.value);

describe("categoriesFor", () => {
  it("offers each type its own kind, never an archived category", () => {
    expect(codes(categoriesFor("expense", categories))).toEqual(["1"]);
    expect(codes(categoriesFor("income", categories))).toEqual(["2"]);
    expect(codes(categoriesFor("transfer", categories))).toEqual(["3"]);
  });
  it("offers all but the archived without a switch (a payment's form)", () => {
    expect(codes(categoriesFor(null, categories))).toEqual(["1", "2", "3"]);
  });
});

describe("methodsFor", () => {
  it("keeps TR out of Despesa and Receita, and every other method in, transfer-kind ones too", () => {
    for (const type of ["expense", "income"] as const) expect(codes(methodsFor(type, methods, true))).toEqual(["DB", "CC", "PIX", "SQ", "IV"]);
  });
  it("lists the transfer-kind methods under Transferência, TR with accounts only", () => {
    expect(codes(methodsFor("transfer", methods, true))).toEqual(["SQ", "IV", "TR"]);
    expect(codes(methodsFor("transfer", methods, false))).toEqual(["SQ", "IV"]);
  });
  it("is as before the switch without one: all but archived, TR with accounts only", () => {
    expect(codes(methodsFor(null, methods, true))).toEqual(["DB", "CC", "PIX", "SQ", "IV", "TR"]);
    expect(codes(methodsFor(null, methods, false))).toEqual(["DB", "CC", "PIX", "SQ", "IV"]);
  });
});

describe("pickedAfterSwitch", () => {
  const after = (next: Parameters<typeof pickedAfterSwitch>[0], category: string | null, method: string | null, hasAccounts = true) => pickedAfterSwitch(next, { category, method }, categories, methods, hasAccounts);

  it("keeps a transfer-kind method with an expense category on Despesa", () => {
    expect(after("expense", "1", "IV")).toEqual({ category: "1", method: "IV" });
  });
  it("clears the category of the other kind, and keeps a method that still fits", () => {
    expect(after("income", "1", "DB")).toEqual({ category: null, method: "DB" });
    expect(after("expense", "3", "SQ")).toEqual({ category: null, method: "SQ" });
  });
  it("opens Transferência on TR when there are accounts and no transfer method was picked", () => {
    expect(after("transfer", "1", "DB")).toEqual({ category: null, method: "TR" });
    expect(after("transfer", null, null)).toEqual({ category: null, method: "TR" });
  });
  it("keeps the transfer method picked on Transferência, with its transfer category", () => {
    expect(after("transfer", "3", "SQ")).toEqual({ category: "3", method: "SQ" });
  });
  it("leaves the method empty on Transferência without accounts", () => {
    expect(after("transfer", "1", "DB", false)).toEqual({ category: null, method: null });
  });
  it("drops TR when leaving Transferência", () => {
    expect(after("expense", null, "TR")).toEqual({ category: null, method: null });
    expect(after("income", null, "TR")).toEqual({ category: null, method: null });
  });
});

describe("pickableCategories", () => {
  const list = [
    { value: "1", archived: false },
    { value: "2", archived: true },
    { value: "3", archived: false, appOnly: true },
  ] as Parameters<typeof pickableCategories>[0];
  const values = (keep?: string) => pickableCategories(list, keep).map((c) => c.value);

  it("leaves out archived and app-only ones, unless already there (#492)", () => {
    expect(values()).toEqual(["1"]);
    expect(values("3")).toEqual(["1", "3"]);
  });
});
