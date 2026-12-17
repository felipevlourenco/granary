"use client";

import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useActionState, useEffect, startTransition, useState, useTransition, ViewTransition } from "react";
import { Alert, Button, DateInput, IconButton, Menu, MenuItem, MenuSeparator, Modal, Radio, RadioGroup, Select, Tag, TextField, Switch } from "tintora";
import {
  archiveAccountAction,
  type CadastroState,
  moveAccounts,
  previewAccountBalance,
  removeAccount,
  restoreAccountAction,
  saveAccount,
} from "@/app/cadastros/actions";
import type { Locale } from "@/i18n/locales";
import { suggestedBankSite } from "@/lib/banks";
import type { AccountRow, AccountsPage } from "@/lib/domain/accounts";
import { CURRENCIES, CURRENCY_NAME, CURRENCY_SYMBOL, type Currency, outsideBudget } from "@/lib/currency";
import { formatAmountInput, formatMoney, formatShortDate } from "@/lib/format";
import { proposeFundingCodes } from "@/lib/funding";
import { GLYPH_KEYS } from "@/lib/glyphs";
import { USER_ACCOUNT_TYPES } from "@/lib/schemas/account.schema";
import { GlyphMark } from "./account-icon";
import "./cadastros-form.scss";
import "./cadastros-accounts.scss";

const CURRENCY_OPTIONS = CURRENCIES.map((value) => ({ value, label: CURRENCY_NAME[value] }));

/** The symbol an account wears without a bank icon (T128): one of a few, or none. */
function GlyphPicker({ value, onChange }: { value: string; onChange: (glyph: string) => void }) {
  const t = useTranslations("setup");
  return (
    <div className="cadastros-form__field">
      <span className="cadastros-form__label" id="glyph-label">
        {t("glyph")}
      </span>
      <div role="group" aria-labelledby="glyph-label" className="glyph-picker">
        <button type="button" className="glyph-picker__option" aria-pressed={value === ""} aria-label={t("glyphNone")} onClick={() => onChange("")}>
          <span aria-hidden="true">—</span>
        </button>
        {GLYPH_KEYS.map((key) => (
          <button key={key} type="button" className="glyph-picker__option" aria-pressed={value === key} aria-label={t(`glyphs.${key}`)} onClick={() => onChange(key)}>
            <GlyphMark glyph={key} />
          </button>
        ))}
      </div>
      <input type="hidden" name="glyph" value={value} />
      <span className="cadastros-form__note">{t("glyphHint")}</span>
    </div>
  );
}

/**
 * The form for a new account, or for editing one (`account`). Editing shows the balance before and after.
 * `investment`: an investment account (T128), whose first number is the value today and which has no balance to preview.
 */
export function AccountForm({ account, investment = false, funding = [], usedCodes = [], onClose, onCreated }: { account: AccountRow | null; investment?: boolean; funding?: { id: number; name: string }[]; usedCodes?: string[]; onClose: () => void; onCreated?: (created: { id: number; name: string; currency: Currency }) => void }) {
  const t = useTranslations("setup");
  const locale = useLocale() as Locale;
  const [type, setType] = useState<string>(investment ? "investment" : account?.type === "cash" || account?.type === "investment" ? account.type : "account");
  const [glyph, setGlyph] = useState(account?.glyph ?? "");
  const [name, setName] = useState(account?.name ?? "");
  const [typedSite, setTypedSite] = useState<string | null>(account ? (account.bankSite ?? "") : null); // null: still following the name
  const bankSite = typedSite ?? (type === "cash" ? "" : suggestedBankSite(name)); // "Caixa" in cash is not the bank
  const [currency, setCurrency] = useState<Currency>(account?.currency ?? "EUR");
  const [trackingOnly, setTrackingOnly] = useState(account?.trackingOnly ?? false);
  const locked = !!account && (account.launches > 0 || account.methods.length > 0 || account.values > 0); // its currency stays once something uses the account
  const [opening, setOpening] = useState(account ? formatAmountInput(account.openingBalanceCents, locale) : "");
  const [openingDate, setOpeningDate] = useState(account?.openingDate ?? `${new Date().getFullYear()}-01-01`);
  const [after, setAfter] = useState<number | null>(null);
  const [expectedRate, setExpectedRate] = useState(account?.expectedRate == null ? "" : String(account.expectedRate).replace(".", locale === "en" ? "." : ","));
  const [fundedFrom, setFundedFrom] = useState("");
  const proposed = proposeFundingCodes(name, usedCodes); // T129
  const [codes, setCodes] = useState<{ aporte?: string; resgate?: string }>({});
  const [, startTransition] = useTransition();
  const [state, submit, pending] = useActionState(async (_: CadastroState, formData: FormData) => {
    const result = await saveAccount(_, formData);
    if (result.ok) {
      onClose();
      if (result.createdAccount) onCreated?.(result.createdAccount);
    }
    return result;
  }, { ok: false });

  // The balance this opening balance and date would give, as typed (after a short pause).
  useEffect(() => {
    if (!account || investment) return;
    let current = true;
    const timer = setTimeout(() => {
      previewAccountBalance(account.id, opening, openingDate).then((cents) => current && setAfter(cents));
    }, 250);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [account, investment, opening, openingDate]);

  const changed = account && after !== null && after !== account.balanceCents;

  return (
    <Modal
      open
      onClose={onClose}
      title={t(investment ? (account ? "editInvestment" : "newInvestment") : account ? "editAccount" : "newAccount")}
      closeLabel={t("close")}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button variant="primary" type="submit" form="account-form" loading={pending}>
            {t("save")}
          </Button>
        </>
      }
    >
      <form
        id="account-form"
        className="cadastros-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation(); // opened from inside another form (a method's): it must not submit too
          const formData = new FormData(event.currentTarget);
          startTransition(() => submit(formData));
        }}
      >
        {state.error && <Alert status="error" title={state.error} />}
        {account && <input type="hidden" name="id" value={account.id} />}
        <TextField label={t("name")} name="name" value={name} onChange={(e) => setName(e.target.value)} error={state.fields?.name} autoComplete="off" data-autofocus />
        <TextField
          label={t("bankSite")}
          name="bankSite"
          value={bankSite}
          onChange={(e) => setTypedSite(e.target.value)}
          inputMode="url"
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          hint={t("bankSiteHint")}
          error={state.fields?.bankSite}
        />
        {investment ? (
          <input type="hidden" name="type" value="investment" />
        ) : (
          <div className="cadastros-form__field">
            <span className="cadastros-form__label">{t("type")}</span>
            <Select aria-label={t("type")} name="type" options={USER_ACCOUNT_TYPES.map((value) => ({ value, label: t(`accountType.${value}`) }))} value={type as "account"} onValueChange={setType} />
          </div>
        )}
        <GlyphPicker value={glyph} onChange={setGlyph} />
        {investment && (
          <TextField label={t("expectedRate")} name="expectedRate" value={expectedRate} onChange={(e) => setExpectedRate(e.target.value)} inputMode="decimal" autoComplete="off" hint={t("expectedRateHint")} error={state.fields?.expectedRate} />
        )}
        {investment && !account && funding.length > 0 && (
          <div className="cadastros-form__field">
            <span className="cadastros-form__label">{t("fundedFrom")}</span>
            <Select aria-label={t("fundedFrom")} name="fundedFrom" options={[{ value: "", label: t("fundedNothing") }, ...funding.map((a) => ({ value: String(a.id), label: a.name }))]} value={fundedFrom} onValueChange={setFundedFrom} />
            {state.fields?.fundedFrom ? <span className="cadastros-form__note" role="alert">{state.fields.fundedFrom}</span> : <span className="cadastros-form__note">{t("fundedHint")}</span>}
            {fundedFrom && (
              <div className="cadastros-form__pair">
                <TextField label={t("aporteCode")} name="aporteCode" value={codes.aporte ?? proposed.aporte} onChange={(e) => setCodes((c) => ({ ...c, aporte: e.target.value }))} maxLength={3} autoComplete="off" error={state.fields?.aporteCode} />
                <TextField label={t("resgateCode")} name="resgateCode" value={codes.resgate ?? proposed.resgate} onChange={(e) => setCodes((c) => ({ ...c, resgate: e.target.value }))} maxLength={3} autoComplete="off" error={state.fields?.resgateCode} />
              </div>
            )}
          </div>
        )}
        <div className="cadastros-form__field">
          <span className="cadastros-form__label">{t("currency")}</span>
          <Select aria-label={t("currency")} name={locked ? undefined : "currency"} options={CURRENCY_OPTIONS} value={currency} onValueChange={setCurrency} disabled={locked} />
          {locked && <span className="cadastros-form__note">{t("currencyLocked")}</span>}
        </div>
        {!investment && (
        <div className="cadastros-form__field">
          <span className="cadastros-form__switch">
            <Switch aria-label={t("trackingOnly")} checked={trackingOnly} onCheckedChange={setTrackingOnly} />
            <span aria-hidden="true">{t("trackingOnly")}</span>
          </span>
          <input type="hidden" name="trackingOnly" value={String(trackingOnly)} />
          <span className="cadastros-form__note">{t("trackingNote")}</span>
        </div>
        )}
        <div className="cadastros-form__pair">
          <TextField
            label={t(investment ? "valueToday" : "opening", { symbol: CURRENCY_SYMBOL[currency] })}
            name="opening"
            value={opening}
            onChange={(e) => setOpening(e.target.value)}
            inputMode="decimal"
            autoComplete="off"
            hint={t(investment ? "valueTodayHint" : "openingHint")}
            error={state.fields?.opening}
          />
          <DateInput label={t("openingDate")} name="openingDate" locale={locale === "pt-BR" ? "pt-BR" : "en-GB"} value={openingDate || null} onChange={(v) => setOpeningDate(v ?? "")} error={state.fields?.openingDate} />
        </div>
        <p className="cadastros-form__note" aria-live="polite">
          {investment
            ? t("valueTodayNote")
            : account
            ? changed
              ? t("balanceChange", { before: formatMoney(account.balanceCents, currency, locale), after: formatMoney(after, currency, locale) })
              : t("balanceToday", { balance: formatMoney(account.balanceCents, currency, locale) })
            : t("balanceNew")}
        </p>
      </form>
    </Modal>
  );
}

/** Archiving: the balance that leaves the total, and what happens to the methods that use the account. */
function ArchiveDialog({ account, others, onClose }: { account: AccountRow; others: AccountRow[]; onClose: () => void }) {
  const t = useTranslations("setup");
  const locale = useLocale() as Locale;
  const methods = account.methods.filter((m) => !m.archived);
  const [choice, setChoice] = useState<"archive" | "move">("archive");
  const [target, setTarget] = useState<string>(String(others[0]?.id ?? ""));
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  const names = new Intl.ListFormat(locale).format(methods.map((m) => `${m.code} ${m.name}`));

  return (
    <Modal
      open
      onClose={onClose}
      role="alertdialog"
      size="sm"
      title={t("archiveTitle", { name: account.name })}
      closeLabel={t("close")}
      description={
        <>
          {t("archiveAccountText", { balance: formatMoney(account.balanceCents, account.currency, locale) })}
          {methods.length > 0 && ` ${t("archiveAccountMethods", { names })}`}
        </>
      }
      actions={
        <>
          <Button variant="secondary" onClick={onClose} data-autofocus>
            {t("cancel")}
          </Button>
          <Button
            variant="primary"
            loading={pending}
            onClick={() =>
              start(async () => {
                const result = await archiveAccountAction(account.id, methods.length > 0 && choice === "move" ? Number(target) : null);
                if (result.ok) onClose();
                else setError(result.error);
              })
            }
          >
            {t("archiveAccount")}
          </Button>
        </>
      }
    >
      {error && <Alert status="error" title={error} />}
      {methods.length > 0 && (
        <RadioGroup aria-label={t("methodsChoice")} value={choice} onValueChange={setChoice} className="cadastros-archive">
          <label className="cadastros-archive__option">
            <Radio value="archive" aria-label={t("archiveMethodsLabel")} />
            <span>{t("archiveMethods", { count: methods.length })}</span>
          </label>
          <label className="cadastros-archive__option">
            <Radio value="move" aria-label={t("moveMethodsLabel")} disabled={others.length === 0} />
            <span>{t("moveMethods", { count: methods.length })}</span>
          </label>
          {choice === "move" && (
            <Select aria-label={t("targetAccount")} options={others.map((o) => ({ value: String(o.id), label: o.name }))} value={target} onValueChange={setTarget} />
          )}
        </RadioGroup>
      )}
    </Modal>
  );
}

function DeleteDialog({ account, onClose }: { account: AccountRow; onClose: () => void }) {
  const t = useTranslations("setup");
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  return (
    <Modal
      open
      onClose={onClose}
      role="alertdialog"
      size="sm"
      title={t("deleteTitle", { name: account.name })}
      closeLabel={t("close")}
      description={t("deleteAccountText")}
      actions={
        <>
          <Button variant="secondary" onClick={onClose} data-autofocus>
            {t("cancel")}
          </Button>
          <Button
            variant="primary"
            className="button--destructive"
            loading={pending}
            onClick={() =>
              start(async () => {
                const result = await removeAccount(account.id);
                if (result.ok) onClose();
                else setError(result.error);
              })
            }
          >
            {t("delete")}
          </Button>
        </>
      }
    >
      {error && <Alert status="error" title={error} />}
    </Modal>
  );
}

/** "Cadastros › Contas": the accounts, in the dashboard's order, and the archived ones. */
export function CadastrosAccounts({ page, showArchived }: { page: AccountsPage; showArchived: boolean }) {
  const router = useRouter();
  const t = useTranslations("setup");
  const locale = useLocale() as Locale;
  const [editing, setEditing] = useState<AccountRow | "new" | null>(null);
  const [archiving, setArchiving] = useState<AccountRow | null>(null);
  const [deleting, setDeleting] = useState<AccountRow | null>(null);
  const [dragging, setDragging] = useState<number | null>(null);
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();

  // The new order shows at once, in a transition so the rows glide (<ViewTransition> animates only those);
  // the server's copy replaces it when it arrives.
  const [order, setOrder] = useState<number[] | null>(null);
  const [seen, setSeen] = useState(page);
  if (seen !== page) {
    setSeen(page);
    setOrder(null);
  }
  const base = page.active.filter((a) => a.type !== "card");
  const mine = order ? order.flatMap((id) => base.filter((a) => a.id === id)) : base;
  const cards = page.active.filter((a) => a.type === "card");

  const reorder = (from: number, to: number) => {
    if (from === to) return;
    const ids = mine.map((a) => a.id);
    ids.splice(to, 0, ...ids.splice(from, 1));
    startTransition(() => setOrder(ids));
    start(async () => {
      const result = await moveAccounts(ids);
      if (!result.ok) startTransition(() => setOrder(null));
      setError(result.ok ? undefined : result.error);
    });
  };

  const run = (action: () => Promise<CadastroState>) =>
    start(async () => {
      const result = await action();
      setError(result.ok ? undefined : result.error);
    });

  const subtitle = (a: AccountRow) => t("accountSubtitle", { type: t(`accountType.${a.type}`), amount: formatMoney(a.openingBalanceCents, a.currency, locale), date: formatShortDate(a.openingDate, locale) });
  const launches = (a: AccountRow) => t("launches", { count: a.launches });

  if (showArchived) {
    return (
      <div className="cadastros-accounts">
        {error && <Alert status="error">{error}</Alert>}
        {page.archived.length === 0 ? (
          <p className="cadastros-accounts__empty">{t("noArchivedAccounts")}</p>
        ) : (
          <ul className="cadastros-accounts__list" aria-label={t("archivedAccounts")}>
            {page.archived.map((a) => (
              <li key={a.id} className="cadastros-accounts__row" data-archived>
                <span className="cadastros-accounts__name">
                  {a.name}
                  <small>{subtitle(a)}</small>
                </span>
                <span className="cadastros-accounts__launches">{launches(a)}</span>
                <span className="cadastros-accounts__balance">{formatMoney(a.balanceCents, a.currency, locale)}</span>
                <Button variant="secondary" size="small" loading={pending} onClick={() => run(() => restoreAccountAction(a.id))}>
                  {t("restore")}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  return (
    <div className="cadastros-accounts" aria-busy={pending}>
      <div className="cadastros-accounts__bar">
        <Button variant="primary" size="small" data-tour="setup-add-accounts" onClick={() => setEditing("new")}>
          {t("addAccount")}
        </Button>
      </div>
      {error && <Alert status="error">{error}</Alert>}
      <ul className="cadastros-accounts__list" aria-label={t("accounts")}>
        {mine.map((a, i) => (
          <ViewTransition key={a.id}>
          <li
            className="cadastros-accounts__row"
            draggable
            data-dragging={dragging === a.id || undefined}
            onDragStart={() => setDragging(a.id)}
            onDragEnd={() => setDragging(null)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => {
              const from = mine.findIndex((m) => m.id === dragging);
              setDragging(null);
              if (from >= 0) reorder(from, i);
            }}
          >
            <span className="cadastros-accounts__name">
              <span className="cadastros-accounts__grip" aria-hidden="true">
                ⠿
              </span>
              <span>
                {a.name} {a.trackingOnly && <Tag size="small">{t("trackingTag")}</Tag>}
                <small>{subtitle(a)}</small>
              </span>
            </span>
            <span className="cadastros-accounts__launches">{launches(a)}</span>
            <span className="cadastros-accounts__balance">{formatMoney(a.balanceCents, a.currency, locale)}</span>
            <Menu trigger={<IconButton icon="⋯" aria-label={t("actionsFor", { name: a.name })} size="small" />} aria-label={t("actionsFor", { name: a.name })} align="end">
              <MenuItem onSelect={() => setEditing(a)}>{t("edit")}</MenuItem>
              {outsideBudget(a) && <MenuItem onSelect={() => router.push(`/contas/${a.id}`)}>{t("seeSpending")}</MenuItem>}
              <MenuItem disabled={i === 0} onSelect={() => reorder(i, i - 1)}>
                {t("moveUp")}
              </MenuItem>
              <MenuItem disabled={i === mine.length - 1} onSelect={() => reorder(i, i + 1)}>
                {t("moveDown")}
              </MenuItem>
              <MenuSeparator />
              <MenuItem onSelect={() => setArchiving(a)}>{t("archive")}</MenuItem>
              {a.methods.length === 0 && (
                <MenuItem destructive onSelect={() => setDeleting(a)}>
                  {t("delete")}
                </MenuItem>
              )}
            </Menu>
          </li>
          </ViewTransition>
        ))}
        {cards.map((a) => (
          <li key={a.id} className="cadastros-accounts__row" data-system>
            <span className="cadastros-accounts__name">
              <span>
                {a.name} <Tag variant="card">{t("builtIn")}</Tag>
                <small>{t("cardDebt")}</small>
              </span>
            </span>
            <span className="cadastros-accounts__launches">{launches(a)}</span>
            <span className="cadastros-accounts__balance">{formatMoney(a.balanceCents, a.currency, locale)}</span>
            <span />
          </li>
        ))}
      </ul>
      <p className="cadastros-accounts__note">{t("accountsNote")}</p>

      {editing && <AccountForm key={editing === "new" ? "new" : editing.id} account={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
      {archiving && <ArchiveDialog account={archiving} others={mine.filter((m) => m.id !== archiving.id && m.currency === archiving.currency)} onClose={() => setArchiving(null)} />}
      {deleting && <DeleteDialog account={deleting} onClose={() => setDeleting(null)} />}
    </div>
  );
}
