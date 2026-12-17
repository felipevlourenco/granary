"use client";

import { useTranslations } from "next-intl";
import { type ComponentProps, type ReactNode, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Combobox } from "tintora";
import { categoriesFor, type TransactionType } from "@/lib/domain/transaction-type";
import type { CategoryOption } from "@/lib/domain/transactions";
import { INCOME_GROUP_NAME } from "@/lib/schemas/category.schema";
import { CategoryForm } from "./cadastros-categories";

const CREATE = "__create__";
const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase(); // as the Combobox filters

type Props = Omit<ComponentProps<typeof Combobox<string>>, "options" | "value" | "defaultValue" | "onValueChange"> & {
  options: CategoryOption[]; // the ones to choose from (not archived)
  value?: string | null;
  defaultValue?: string | null;
  /** `createdKind`: the kind the category was saved as, when this pick made it (it may not be the `type`'s). */
  onValueChange?: (value: string, createdKind?: "income" | "expense") => void;
  /** Novo lançamento's switch (TX-V13): lists only the categories of this type, and a new category opens as its kind. */
  type?: TransactionType | null;
};

/**
 * The category picker. When what is typed matches nothing, the list ends with "+ Criar categoria
 * “xyz”": it opens the form with the name filled in, makes the category and selects it (T59).
 */
export function CategoryCombobox({ options, value, defaultValue, onValueChange, type = null, onInput, onBlur, onKeyDown, ...rest }: Props): ReactNode {
  const t = useTranslations("transactions");
  const [typed, setTyped] = useState("");
  const [creating, setCreating] = useState<string | null>(null); // the name typed, while the form is open
  const [added, setAdded] = useState<CategoryOption[]>([]); // made here, until the page's list has them
  const [own, setOwn] = useState<string | null>(defaultValue ?? null);
  const box = useRef<HTMLDivElement>(null);
  const current = value !== undefined ? value : own;

  const all = [...options, ...added.filter((a) => !options.some((o) => o.value === a.value))];
  const listed = categoriesFor(type, all);
  const offer = typed.trim() !== "" && !listed.some((o) => plain(o.label).includes(plain(typed)));
  const shown = offer ? [...listed, { value: CREATE, label: t("createCategory", { name: typed }) }] : listed;
  const groups = [...new Map(all.map((o) => [o.groupId, { id: o.groupId, name: o.group, income: o.group === INCOME_GROUP_NAME }])).values()];

  const choose = (next: string) => {
    setTyped("");
    if (next === CREATE) return setCreating(typed.trim());
    setOwn(next);
    onValueChange?.(next);
  };

  return (
    <div ref={box} style={{ display: "contents" }}>
      <Combobox
        {...rest}
        options={shown}
        value={current}
        onValueChange={choose}
        onInput={(e) => {
          setTyped(e.currentTarget.value);
          onInput?.(e);
        }}
        onBlur={(e) => {
          setTyped("");
          onBlur?.(e);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") setTyped("");
          // Nothing matches, so the offer is all the list holds; the Combobox has no active item for it yet.
          if (e.key === "Enter" && offer) {
            e.preventDefault();
            e.stopPropagation(); // not the entry row's Enter, which saves a launch
            choose(CREATE);
            return;
          }
          onKeyDown?.(e);
        }}
      />
      {creating !== null &&
        createPortal(
          // The portal keeps the form out of the one it was opened from; the events stop here so neither the
          // transaction form nor the entry row (Enter saves a launch) hears them.
          <div style={{ display: "contents" }} onKeyDown={(e) => e.stopPropagation()} onSubmit={(e) => e.stopPropagation()}>
            <CategoryForm
              category={null}
              groups={groups}
              defaultName={creating}
              defaultKind={type === "income" ? "income" : "expense"}
              onClose={() => {
                setCreating(null);
                box.current?.querySelector<HTMLElement>("input[role=combobox]")?.focus();
              }}
              onCreated={({ id, name, group, groupId, kind }) => {
                setAdded((list) => [...list, { value: String(id), label: `${group} › ${name}`, group, groupId, subgroup: name, kind, archived: false }]);
                setOwn(String(id));
                onValueChange?.(String(id), kind);
              }}
            />
          </div>,
          document.body,
        )}
    </div>
  );
}
