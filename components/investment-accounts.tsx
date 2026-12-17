"use client";

import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useState, useTransition } from "react";
import { Alert, Button, IconButton, Menu, MenuItem, Modal, Select, Tag, TextField } from "tintora";
import { archiveAccountAction, type CadastroState, createFundingAction, removeAccount, restoreAccountAction } from "@/app/cadastros/actions";
import { saveBalance } from "@/app/investimentos/actions";
import type { Locale } from "@/i18n/locales";
import { CURRENCY_SYMBOL } from "@/lib/currency";
import { proposeFundingCodes } from "@/lib/funding";
import type { AccountRow } from "@/lib/domain/accounts";
import { formatMoney, monthLabel } from "@/lib/format";
import { MONTH_KEYS } from "@/lib/domain/reference-month";
import { AccountIcon } from "./account-icon";
import { AccountForm } from "./cadastros-accounts";
import "./investment-accounts.css";

export interface InvestmentListItem {
  account: AccountRow;
  value: { cents: number; asOf?: string } | null; // today's, or the last one before it
}

/** "Update value": the amount for the current month, as the grid's cell takes it. */
function ValueDialog({ item, onClose }: { item: InvestmentListItem; onClose: () => void }) {
  const t = useTranslations("investments");
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  const { account } = item;
  return (
    <Modal open onClose={onClose} size="sm" title={t("updateValueOf", { name: account.name })} closeLabel={t("close")}>
      <form
        className="investment-accounts__form"
        onSubmit={(event) => {
          event.preventDefault();
          start(async () => {
            const now = new Date();
            const result = await saveBalance(account.id, now.getFullYear(), now.getMonth() + 1, typed);
            if (result.ok) onClose();
            else setError(result.error);
          });
        }}
      >
        <TextField label={t("valueIn", { symbol: CURRENCY_SYMBOL[account.currency] })} value={typed} onChange={(event) => setTyped(event.target.value)} inputMode="decimal" autoComplete="off" error={error} autoFocus />
        <Button type="submit" variant="primary" loading={pending}>
          {t("save")}
        </Button>
      </form>
    </Modal>
  );
}

/** "Create funding methods" (T129): the two methods that move money between an account and this investment. */
function FundingDialog({ account, funding, usedCodes, onClose }: { account: AccountRow; funding: { id: number; name: string }[]; usedCodes: string[]; onClose: () => void }) {
  const t = useTranslations("investments");
  const proposed = proposeFundingCodes(account.name, usedCodes);
  const [from, setFrom] = useState(String(funding[0]?.id ?? ""));
  const [aporte, setAporte] = useState(proposed.aporte);
  const [resgate, setResgate] = useState(proposed.resgate);
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  return (
    <Modal open onClose={onClose} size="sm" title={t("createFundingOf", { name: account.name })} closeLabel={t("close")}>
      <form
        className="investment-accounts__form"
        onSubmit={(event) => {
          event.preventDefault();
          start(async () => {
            const result = await createFundingAction(account.id, Number(from), aporte, resgate);
            if (result.ok) onClose();
            else setError(result.error ?? Object.values(result.fields ?? {})[0]);
          });
        }}
      >
        <Select aria-label={t("fundedFrom")} options={funding.map((a) => ({ value: String(a.id), label: a.name }))} value={from} onValueChange={setFrom} />
        <TextField label={t("aporteCode")} value={aporte} onChange={(e) => setAporte(e.target.value)} maxLength={3} autoComplete="off" />
        <TextField label={t("resgateCode")} value={resgate} onChange={(e) => setResgate(e.target.value)} maxLength={3} autoComplete="off" error={error} />
        <Button type="submit" variant="primary" loading={pending}>
          {t("save")}
        </Button>
      </form>
    </Modal>
  );
}

/** The Contas tab: every investment account with its value, to create, edit, update, archive and restore. */
export function InvestmentAccounts({ active, archived, funding, usedCodes, startNew = false }: { active: InvestmentListItem[]; archived: InvestmentListItem[]; funding: { id: number; name: string }[]; usedCodes: string[]; startNew?: boolean }) {
  const t = useTranslations("investments");
  const locale = useLocale() as Locale;
  const router = useRouter();
  const [editing, setEditing] = useState<AccountRow | "new" | null>(startNew ? "new" : null); // "Criar a primeira conta" on Painel opens the form
  const closeForm = () => {
    setEditing(null);
    if (startNew) router.replace("/investimentos?tab=contas", { scroll: false });
  };
  const [updating, setUpdating] = useState<InvestmentListItem | null>(null);
  const [funding_, setFunding] = useState<AccountRow | null>(null);
  const [error, setError] = useState<string>();
  const [, start] = useTransition();
  const run = (action: () => Promise<CadastroState>) =>
    start(async () => {
      const result = await action();
      setError(result.ok ? undefined : result.error);
    });
  const month = (asOf: string) => `${monthLabel(MONTH_KEYS[Number(asOf.slice(5)) - 1], locale)} ${asOf.slice(0, 4)}`;

  const row = (item: InvestmentListItem, isArchived: boolean) => {
    const { account, value } = item;
    const unused = account.values === 0 && account.launches === 0 && account.methods.length === 0;
    return (
      <li key={account.id} id={`account-${account.id}`} className="investment-accounts__row">
        <AccountIcon name={account.name} bankIcon={account.bankIcon} glyph={account.glyph} />
        <span className="investment-accounts__name">
          {account.name} <Tag size="small">{CURRENCY_SYMBOL[account.currency]}</Tag>
        </span>
        <span className="investment-accounts__value">
          {value ? formatMoney(value.cents, account.currency, locale) : <span className="investment-accounts__muted">{t("noValue")}</span>}
          {value?.asOf && <small className="investment-accounts__muted">{t("asOf", { month: month(value.asOf) })}</small>}
        </span>
        {isArchived ? (
          <Button variant="secondary" size="small" aria-label={t("restoreOf", { name: account.name })} onClick={() => run(() => restoreAccountAction(account.id))}>
            {t("restore")}
          </Button>
        ) : (
          <Menu trigger={<IconButton icon="⋯" size="small" aria-label={t("actionsFor", { name: account.name })} />} aria-label={t("actionsFor", { name: account.name })}>
            <MenuItem onSelect={() => setUpdating(item)}>{t("updateValue")}</MenuItem>
            <MenuItem onSelect={() => setEditing(account)}>{t("edit")}</MenuItem>
            {account.methods.length === 0 && funding.some((f) => f.id !== account.id) && <MenuItem onSelect={() => setFunding(account)}>{t("createFunding")}</MenuItem>}
            <MenuItem onSelect={() => run(() => archiveAccountAction(account.id, null))}>{t("archive")}</MenuItem>
            {unused && (
              <MenuItem destructive onSelect={() => run(() => removeAccount(account.id))}>
                {t("delete")}
              </MenuItem>
            )}
          </Menu>
        )}
      </li>
    );
  };

  return (
    <div className="investment-accounts">
      <div className="investment-accounts__head">
        <p className="investment-accounts__muted">{t("accountsHelp")}</p>
        <Button variant="primary" data-tour="investments-new-account" onClick={() => setEditing("new")}>
          {t("newAccount")}
        </Button>
      </div>
      {error && <Alert status="error">{error}</Alert>}
      {active.length === 0 ? <p>{t("accountsEmpty")}</p> : <ul className="investment-accounts__list">{active.map((item) => row(item, false))}</ul>}
      {archived.length > 0 && (
        <div>
          <h3 className="investment-accounts__subtitle">{t("archivedList")}</h3>
          <ul className="investment-accounts__list">{archived.map((item) => row(item, true))}</ul>
        </div>
      )}
      {editing && <AccountForm investment funding={funding} usedCodes={usedCodes} account={editing === "new" ? null : editing} onClose={closeForm} />}
      {funding_ && <FundingDialog account={funding_} funding={funding.filter((f) => f.id !== funding_.id)} usedCodes={usedCodes} onClose={() => setFunding(null)} />}
      {updating && <ValueDialog item={updating} onClose={() => setUpdating(null)} />}
    </div>
  );
}
