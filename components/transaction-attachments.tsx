"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Alert, Button, Modal } from "tintora";
import { attachToTransaction, detachFromTransaction, documentsChanged } from "@/app/transactions/documents-actions";
import type { AttachedDocument } from "./attachment-list";
import { AttachmentPopover } from "./attachment-popover";
import { DocumentUploadField } from "./document-upload-field";

interface Props {
  transactionId: number;
  /** The transaction's description, for the popover's and the dialog's names. */
  subject: string;
  documents: AttachedDocument[];
  /** Whether a PDF can be added (an expense); a transaction that cannot still lists what it has. */
  canAdd: boolean;
  maxBytes: number;
  /** The table's cell cursor, passed on to the paperclip. */
  cell?: { "data-cell": string; tabIndex?: number; onFocus?: () => void };
}

/**
 * T189: a transaction's paperclip. The count shows when there are PDFs; empty, it is the place to add the first. The list, with
 * preview, download and removal, opens in a popover; adding opens a dialog (uploading is an explicit action, never part of the row's
 * keyboard flow). A new PDF is put on the transaction as soon as the server has checked it. Allowed in a closed month: it moves no amount.
 */
export function TransactionAttachments({ transactionId, subject, documents, canAdd, maxBytes, cell }: Props) {
  const t = useTranslations();
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string>();
  const words = (key: string) => (t.has(`invoiceErrors.${key}`) ? t(`invoiceErrors.${key}`) : t("documents.transaction.failed"));
  const settle = async (result: Promise<{ ok: true } | { ok: false; error: string }>) => {
    const done = await result;
    setError(done.ok ? undefined : words(done.error));
    return done.ok;
  };

  return (
    <>
      <AttachmentPopover
        documents={documents}
        subject={subject}
        triggerProps={cell}
        onDelete={async (id) => {
          // The server keeps a document an invoice still holds, so it comes off the receipt first, then goes from storage.
          if (!(await settle(detachFromTransaction(id)))) return;
          const gone = await fetch(`/api/documents/${id}`, { method: "DELETE" }).then((r) => r.ok, () => false);
          setError(gone ? undefined : t("documents.transaction.failed"));
          await documentsChanged();
        }}
      >
        {canAdd && (
          <Button variant="secondary" size="small" onClick={() => setAdding(true)}>
            {t("documents.transaction.add")}
          </Button>
        )}
        {error && <Alert status="error">{error}</Alert>}
      </AttachmentPopover>
      <Modal
        open={adding}
        onClose={() => setAdding(false)}
        title={t("documents.transaction.addTitle", { subject })}
        closeLabel={t("documents.transaction.close")}
        actions={<Button variant="secondary" onClick={() => setAdding(false)}>{t("documents.transaction.close")}</Button>}
      >
        {error && <Alert status="error">{error}</Alert>}
        <DocumentUploadField maxBytes={maxBytes} onUploaded={(documentId) => settle(attachToTransaction(transactionId, documentId))} />
      </Modal>
    </>
  );
}
