"use client";

import { useLocale, useTranslations } from "next-intl";
import { useActionState, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { Alert, Button, IconButton, Menu, MenuItem, MenuSeparator, Modal, Select, Tag, TextField } from "tintora";
import {
  archiveMethodAction,
  type CadastroState,
  previewMethodChange,
  removeMethod,
  restoreMethodAction,
  saveMethod,
} from "@/app/cadastros/actions";
import type { Locale } from "@/i18n/locales";
import type { LegChange, MethodRow, MethodsPage } from "@/lib/domain/payment-methods";
import type { Currency } from "@/lib/currency";
import { formatMoney } from "@/lib/format";
import { TRANSFER_METHOD, USER_METHOD_KINDS } from "@/lib/schemas/payment-method.schema";
import { AccountForm } from "./cadastros-accounts";
import "./cadastros-form.scss";
import "./cadastros-methods.scss";

export interface AccountChoice {
  id: number;
  name: string;
  currency: Currency;
}

const NEW_ACCOUNT = "__new";

type Translate = ReturnType<typeof useTranslations<"setup">>;

/** What a launch does, in words: "Conta Corrente perde €100,00 e Poupança ganha €100,00". */
function effect(t: Translate, locale: Locale, kind: string, from: string | undefined, to: string | undefined, currency: Currency): string {
  const amount = formatMoney(10000, currency, locale);
  const loses = kind !== "income" ? from : undefined;
  const gains = kind !== "spend" ? to : undefined;
  if (loses && gains) return t("effectBoth", { amount, from: loses, to: gains });
  if (loses) return t("effectLoses", { amount, from: loses });
  return gains ? t("effectGains", { amount, to: gains }) : t("effectChoose");
}

/** One account picker that ends with "+ Nova conta": it opens the account form and selects what it makes. */
function AccountSelect({ label, name, value, onValueChange, accounts, error }: { label: string; name: string; value: string | null; onValueChange: (id: string) => void; accounts: AccountChoice[]; error?: string }) {
  const t = useTranslations("setup");
  const [creating, setCreating] = useState(false);
  const [added, setAdded] = useState<AccountChoice[]>([]); // made here, until the page's list has them
  const all = [...accounts, ...added.filter((a) => !accounts.some((o) => o.id === a.id))];
  return (
    <div className="cadastros-form__field">
      <span className="cadastros-form__label">{label}</span>
      <Select
        aria-label={label}
        name={name}
        options={[...all.map((a) => ({ value: String(a.id), label: a.name })), { value: NEW_ACCOUNT, label: t("newAccountOption") }]}
        value={value}
        placeholder={t("chooseAccount")}
        onValueChange={(next) => (next === NEW_ACCOUNT ? setCreating(true) : onValueChange(next))}
      />
      {error && <span className="cadastros-form__note">{error}</span>}
      {creating &&
        createPortal(
          // Out of the method's form, and the events stop here: neither form hears the other's.
          <div style={{ display: "contents" }} onKeyDown={(e) => e.stopPropagation()} onSubmit={(e) => e.stopPropagation()}>
            <AccountForm
              account={null}
              onClose={() => setCreating(false)}
              onCreated={(made) => {
                setAdded((list) => [...list, made]);
                onValueChange(String(made.id));
              }}
            />
          </div>,
          document.body,
        )}
    </div>
  );
}

/** The form for a new method, or for editing one (`method`): the code and the type stay. */
function MethodForm({ method, accounts, onClose }: { method: MethodRow | null; accounts: AccountChoice[]; onClose: () => void }) {
  const t = useTranslations("setup");
  const locale = useLocale() as Locale;
  const [kind, setKind] = useState<(typeof USER_METHOD_KINDS)[number]>(method && method.kind !== "card" ? method.kind : "spend");
  const [from, setFrom] = useState<string | null>(method?.fromAccountId ? String(method.fromAccountId) : null);
  const [to, setTo] = useState<string | null>(method?.toAccountId ? String(method.toAccountId) : null);
  const [change, setChange] = useState<LegChange | null>(null); // the preview a change of accounts has to confirm
  const [, startForm] = useTransition();
  const [state, submit, pending] = useActionState(async (_: CadastroState, formData: FormData) => {
    const result = await saveMethod(_, formData);
    if (result.ok) onClose();
    return result;
  }, { ok: false });

  const name = (id: string | null) => accounts.find((a) => String(a.id) === id)?.name;
  const currencyOf = (id: string | null) => accounts.find((a) => String(a.id) === id)?.currency;
  const legsChanged = !!method && ((method.fromAccountId ? String(method.fromAccountId) : null) !== (kind === "income" ? null : from) || (method.toAccountId ? String(method.toAccountId) : null) !== (kind === "spend" ? null : to));
  const needsConfirm = legsChanged && (method?.launches ?? 0) > 0;

  return (
    <Modal
      open
      onClose={onClose}
      title={method ? t("editNamed", { name: method.name }) : t("newMethod")}
      closeLabel={t("close")}
      actions={
        <>
          <Button variant="secondary" onClick={change ? () => setChange(null) : onClose}>
            {t(change ? "back" : "cancel")}
          </Button>
          <Button variant="primary" type="submit" form="method-form" loading={pending}>
            {t(change ? "confirmChange" : "save")}
          </Button>
        </>
      }
    >
      <form
        id="method-form"
        className="cadastros-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          const formData = new FormData(event.currentTarget);
          if (needsConfirm && !change) {
            // A used method changing accounts moves balances: show how much, then confirm.
            startForm(async () => setChange(await previewMethodChange(method!.code, kind === "income" ? null : Number(from) || null, kind === "spend" ? null : Number(to) || null)));
            return;
          }
          if (change) formData.set("confirmed", "1");
          startForm(() => submit(formData));
        }}
      >
        {state.error && <Alert status="error" title={state.error} />}
        {method && <input type="hidden" name="original" value={method.code} />}
        {change ? (
          <div className="cadastros-methods__confirm" role="status">
            <p>
              {t("movesAccount", { count: change.launches })}
            </p>
            <ul>
              {change.accounts.map((a) => (
                <li key={a.id}>
                  <strong>{a.name}</strong>: {formatMoney(a.before, a.currency, locale)} → {formatMoney(a.after, a.currency, locale)}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <div className="cadastros-form" hidden={!!change}>
            <div className="cadastros-form__field">
              <span className="cadastros-form__label">{t("type")}</span>
              <Select aria-label={t("type")} name={method ? undefined : "kind"} options={USER_METHOD_KINDS.map((value) => ({ value, label: t(`methodKind.${value}`) }))} value={kind} onValueChange={setKind} disabled={!!method} />
              {method && <input type="hidden" name="kind" value={kind} /> /* a disabled field would not submit */}
              <span className="cadastros-form__note">{method ? t("kindFixed") : t(`methodKindHelp.${kind}`)}</span>
            </div>
            <div className="cadastros-form__pair">
              {method ? (
                <div className="cadastros-form__field">
                  <span className="cadastros-form__label">{t("code")}</span>
                  <span className="cadastros-methods__code">{method.code}</span>
                </div>
              ) : (
                <TextField label={t("code")} name="code" maxLength={3} autoComplete="off" hint={t("codeHint")} error={state.fields?.code} data-autofocus />
              )}
              <TextField label={t("name")} name="name" defaultValue={method?.name} autoComplete="off" error={state.fields?.name} data-autofocus={method ? true : undefined} />
            </div>
            {kind !== "income" && <AccountSelect label={t("takesFrom")} name="fromAccountId" value={from} onValueChange={setFrom} accounts={accounts.filter((a) => !currencyOf(to) || a.currency === currencyOf(to))} error={state.fields?.fromAccountId} />}
            {kind !== "spend" && <AccountSelect label={t("putsIn")} name="toAccountId" value={to} onValueChange={setTo} accounts={accounts.filter((a) => !currencyOf(from) || a.currency === currencyOf(from))} error={state.fields?.toAccountId} />}
            <p className="cadastros-form__note" aria-live="polite">
              {effect(t, locale, kind, name(from), name(to), currencyOf(from) ?? currencyOf(to) ?? "EUR")}
              {needsConfirm && ` ${t("confirmFirst")}`}
            </p>
        </div>
      </form>
    </Modal>
  );
}

function DeleteDialog({ method, onClose }: { method: MethodRow; onClose: () => void }) {
  const t = useTranslations("setup");
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  return (
    <Modal
      open
      onClose={onClose}
      role="alertdialog"
      size="sm"
      title={t("deleteTitle", { name: method.name })}
      closeLabel={t("close")}
      description={t("deleteMethodText")}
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
                const result = await removeMethod(method.code);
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

/** "Cadastros › Meios de pagamento": the methods and the accounts they move, and the archived ones. */
export function CadastrosMethods({ page, accounts, showArchived }: { page: MethodsPage; accounts: AccountChoice[]; showArchived: boolean }) {
  const t = useTranslations("setup");
  const legs = (m: MethodRow) => (m.code === TRANSFER_METHOD ? t("legsTransfer") : [m.from && t("legFrom", { account: m.from }), m.to && t("legTo", { account: m.to })].filter(Boolean).join(" · "));
  const launches = (m: MethodRow) => t("launches", { count: m.launches });
  const [editing, setEditing] = useState<MethodRow | "new" | null>(null);
  const [deleting, setDeleting] = useState<MethodRow | null>(null);
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();

  const run = (action: () => Promise<CadastroState>) =>
    start(async () => {
      const result = await action();
      setError(result.ok ? undefined : result.error);
    });

  if (showArchived) {
    return (
      <div className="cadastros-methods">
        {error && <Alert status="error">{error}</Alert>}
        {page.archived.length === 0 ? (
          <p className="cadastros-methods__empty">{t("noArchivedMethods")}</p>
        ) : (
          <ul className="cadastros-methods__list" aria-label={t("archivedMethods")}>
            {page.archived.map((m) => (
              <li key={m.code} className="cadastros-methods__row" data-archived>
                <span className="cadastros-methods__name">
                  <span className="cadastros-methods__badge">{m.code}</span>
                  <span>
                    {m.name}
                    <small>{legs(m)}</small>
                  </span>
                </span>
                <span className="cadastros-methods__launches">{launches(m)}</span>
                {m.own ? (
                  <Tag variant="card">{t("builtIn")}</Tag>
                ) : (
                  <Button variant="secondary" size="small" loading={pending} onClick={() => run(() => restoreMethodAction(m.code))}>
                    {t("restore")}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  return (
    <div className="cadastros-methods" aria-busy={pending}>
      <div className="cadastros-methods__bar">
        <Button variant="primary" size="small" data-tour="setup-add-methods" onClick={() => setEditing("new")}>
          {t("addMethod")}
        </Button>
      </div>
      {error && <Alert status="error">{error}</Alert>}
      <ul className="cadastros-methods__list" aria-label={t("methods")}>
        {page.active.map((m) => (
          <li key={m.code} className="cadastros-methods__row" data-system={m.own || undefined}>
            <span className="cadastros-methods__name">
              <span className="cadastros-methods__badge">{m.code}</span>
              <span>
                {m.name} {m.own && <Tag variant="card">{t("builtIn")}</Tag>}
                <small>
                  {t(`methodKind.${m.kind}`)} · {legs(m)}
                </small>
              </span>
            </span>
            <span className="cadastros-methods__launches">{launches(m)}</span>
            {m.own ? (
              <span />
            ) : (
              <Menu trigger={<IconButton icon="⋯" aria-label={t("actionsFor", { name: m.name })} size="small" />} aria-label={t("actionsFor", { name: m.name })} align="end">
                <MenuItem onSelect={() => setEditing(m)}>{t("edit")}</MenuItem>
                {!m.system && <MenuSeparator />}
                {!m.system && <MenuItem onSelect={() => run(() => archiveMethodAction(m.code))}>{t("archive")}</MenuItem>}
                {!m.system && m.launches === 0 && (
                  <MenuItem destructive onSelect={() => setDeleting(m)}>
                    {t("delete")}
                  </MenuItem>
                )}
              </Menu>
            )}
          </li>
        ))}
      </ul>
      <p className="cadastros-methods__note">
        {t("methodsNote")}
      </p>

      {editing && <MethodForm key={editing === "new" ? "new" : editing.code} method={editing === "new" ? null : editing} accounts={accounts} onClose={() => setEditing(null)} />}
      {deleting && <DeleteDialog method={deleting} onClose={() => setDeleting(null)} />}
    </div>
  );
}
