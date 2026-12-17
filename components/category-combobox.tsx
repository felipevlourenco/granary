"use client";

import type { ComponentProps } from "react";
import { Combobox } from "tintora";
import { categoriesFor, type TransactionType } from "@/lib/domain/transaction-type";
import type { CategoryOption } from "@/lib/domain/transactions";

type Props = Omit<ComponentProps<typeof Combobox<string>>, "options" | "value" | "defaultValue" | "onValueChange"> & {
  options: CategoryOption[];
  value: string | null;
  onValueChange: (value: string) => void;
  type?: TransactionType | null;
};

export function CategoryCombobox({ options, type = null, ...props }: Props) {
  return <Combobox {...props} options={categoriesFor(type, options)} />;
}
