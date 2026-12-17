"use client";

import { useTranslations } from "next-intl";
import { useActionState, useState, useTransition } from "react";
import { Alert, Button, IconButton, Menu, MenuItem, Modal, Select, TextField } from "tintora";
import { archiveCardAction, restoreCardAction, saveCard, type CadastroState } from "@/app/cadastros/actions";
import type { MethodOption } from "@/lib/domain/transactions";
import "./cadastros-form.scss";
import "./cadastros-methods.scss";
import "./card-bill.scss";

const thisMonth = () => new Date().toISOString().slice(0, 7);

function CardForm({ methods, onClose }: { methods: MethodOption[]; onClose: () => void }) {
  const t = useTranslations("cards");
  const [paysWith, setPaysWith] = useState<string>(methods[0]?.value ?? "");
  const [, start] = useTransition();
  const [state, submit, pending] = useActionState(async (_: CadastroState, formData: FormData) => {
    const result = await saveCard(_, formData);
    if (result.ok) onClose();
    return result;
  }, { ok: false });

  return (
    <Modal
      open
      onClose={onClose}
      title={t("newCard")}
      closeLabel={t("close")}
      actions={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button variant="primary" type="submit" form="card-form" loading={pending}>
            {t("save")}
          </Button>
        </>
      }
    >
      <form
        id="card-form"
        className="cadastros-form"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          const formData = new FormData(event.currentTarget);
          start(() => submit(formData));
        }}
      >
        {state.error && <Alert status="error" title={state.error} />}
        <div className="cadastros-form__pair">
          <TextField label={t("name")} name="name" autoComplete="off" error={state.fields?.name} data-autofocus />
          <TextField label={t("code")} name="code" maxLength={3} autoComplete="off" hint={t("codeHint")} error={state.fields?.code} />
        </div>
        <TextField label={t("firstBill")} name="firstMonth" type="month" defaultValue={thisMonth()} error={state.fields?.firstMonth} />
        <div className="cadastros-form__field">
          <span className="cadastros-form__label">{t("paidWith")}</span>
          <Select aria-label={t("paidWith")} name="paysWith" options={methods.map((m) => ({ value: m.value, label: m.label }))} value={paysWith} onValueChange={setPaysWith} />
          {state.fields?.paysWith && <span className="cadastros-form__note">{state.fields.paysWith}</span>}
          <span className="cadastros-form__note">{t("paidWithNote")}</span>
        </div>
      </form>
    </Modal>
  );
}

/** "Novo cartão": opens the form. `methods` are the active spending methods that can pay a bill; `primary` is for the empty page, where it is the one action. */
export function NewCardButton({ methods, primary }: { methods: MethodOption[]; primary?: boolean }) {
  const t = useTranslations("cards");
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button data-tour="cards-add" variant={primary ? "primary" : "secondary"} size={primary ? "medium" : "small"} onClick={() => setOpen(true)}>
        {t("newCard")}
      </Button>
      {open && <CardForm methods={methods} onClose={() => setOpen(false)} />}
    </>
  );
}

/** "Arquivar cartão" for the card on screen: a confirm step that shows why it is refused (an open bill). */
export function CardMenu({ cardId, name }: { cardId: number; name: string }) {
  const t = useTranslations("cards");
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  const close = () => {
    setOpen(false);
    setError(undefined);
  };
  return (
    <>
      <Menu trigger={<IconButton icon="⋯" aria-label={t("actions", { name })} size="small" />} aria-label={t("actions", { name })} align="end">
        <MenuItem onSelect={() => setOpen(true)}>{t("archiveCard")}</MenuItem>
      </Menu>
      {open && (
        <Modal
          open
          onClose={close}
          role="alertdialog"
          size="sm"
          title={t("archiveTitle", { name })}
          closeLabel={t("close")}
          description={t("archiveText")}
          actions={
            <>
              <Button variant="secondary" onClick={close} data-autofocus>
                {t("cancel")}
              </Button>
              <Button
                variant="primary"
                loading={pending}
                onClick={() =>
                  start(async () => {
                    const result = await archiveCardAction(cardId);
                    if (result.ok) close();
                    else setError(result.error);
                  })
                }
              >
                {t("archive")}
              </Button>
            </>
          }
        >
          {error && <Alert status="error" title={error} />}
        </Modal>
      )}
    </>
  );
}

/** Cadastros › Arquivadas › Cartões. */
export function ArchivedCards({ cards }: { cards: { id: number; name: string; code: string }[] }) {
  const t = useTranslations("cards");
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  if (cards.length === 0) return <p className="cadastros-methods__empty">{t("noneArchived")}</p>;
  return (
    <div className="cadastros-methods">
      {error && <Alert status="error" title={error} />}
      <ul className="cadastros-methods__list" aria-label={t("archivedList")}>
        {cards.map((c) => (
          <li key={c.id} className="cadastros-methods__row" data-archived>
            <span className="cadastros-methods__name">{c.name}</span>
            <Button
              variant="secondary"
              size="small"
              loading={pending}
              onClick={() =>
                start(async () => {
                  const result = await restoreCardAction(c.id);
                  setError(result.ok ? undefined : result.error);
                })
              }
            >
              {t("restore")}
            </Button>
          </li>
        ))}
      </ul>
    </div>
  );
}
