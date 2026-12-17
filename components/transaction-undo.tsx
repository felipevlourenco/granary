"use client";

import { startTransition, useEffect, useEffectEvent, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "tintora";
import { restoreTransaction } from "@/app/transactions/actions";

export interface UndoOffer {
  id: number;
  token: string;
  deadline: number;
  description: string;
  date: string;
  formattedDate: string;
  amount: string;
}

export function TransactionUndo({ offer, showContext, onRemove, onRestored, onError }: {
  offer: UndoOffer;
  showContext: boolean;
  onRemove: (id: number) => void;
  onRestored: (transactionId: number) => void;
  onError: (message: string) => void;
}) {
  const t = useTranslations("transactions");
  const inFlight = useRef(false);
  const [pending, setPending] = useState(false);
  const expire = useEffectEvent(() => {
    if (!inFlight.current) onRemove(offer.id);
  });

  useEffect(() => {
    const timeout = setTimeout(expire, Math.max(0, offer.deadline - Date.now()));
    return () => clearTimeout(timeout);
  }, [offer.deadline]);

  function undo() {
    if (inFlight.current) return;
    if (Date.now() >= offer.deadline) {
      onRemove(offer.id);
      return;
    }
    inFlight.current = true;
    setPending(true);
    startTransition(async () => {
      try {
        const result = await restoreTransaction(offer.token);
        onRemove(offer.id);
        if (result.ok) onRestored(result.transactionId);
        else onError(result.message);
      } catch {
        if (Date.now() >= offer.deadline) onRemove(offer.id);
        onError(t("undoUnconfirmed"));
      } finally {
        inFlight.current = false;
        setPending(false);
      }
    });
  }

  return (
    <li className="transactions__undo-offer" data-undo-offer={offer.id}>
      <span className="transactions__undo-text">
        <b>{t("entryDeleted")}<span aria-hidden="true">.</span></b>
        {showContext && <span className="transactions__undo-context">
          <span className="transactions__undo-description">{offer.description}</span>
          <span>· <time dateTime={offer.date}>{offer.formattedDate}</time> · {offer.amount}</span>
        </span>}
      </span>
      <Button
        size="small"
        variant="secondary"
        aria-label={pending ? t("undoPendingOf", { description: offer.description }) : t("undoOf", { description: offer.description })}
        aria-disabled={pending || undefined}
        data-undo-ready={!pending || undefined}
        onClick={undo}
      >
        {pending ? t("undoPending") : t("undo")}
      </Button>
    </li>
  );
}
