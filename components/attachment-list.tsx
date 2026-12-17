"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button, FileList, Modal } from "tintora";
import "./attachment-popover.scss";
import { PdfPreviewDialog } from "./pdf-preview-dialog";

export interface AttachedDocument {
  id: string;
  name: string;
  sizeBytes: number;
}

interface Props {
  documents: AttachedDocument[];
  /** Deletes the file for good, after a confirmation. Without it, the list is read-only. */
  onDelete?: (id: string) => void | Promise<void>;
  disabled?: boolean;
}

/**
 * T188: the documents of one invoice or receipt, with preview, download and one way out: a trash icon that, once confirmed,
 * deletes the file for good.
 */
export function AttachmentList({ documents, onDelete, disabled }: Props) {
  const t = useTranslations("documents");
  const [previewing, setPreviewing] = useState<AttachedDocument | null>(null);
  const [asking, setAsking] = useState<AttachedDocument | null>(null);
  const [working, setWorking] = useState(false);

  const confirm = async () => {
    if (!asking) return;
    setWorking(true);
    try {
      await onDelete?.(asking.id);
    } finally {
      setWorking(false);
      setAsking(null);
    }
  };
  const find = (id: string) => documents.find((d) => d.id === id)!;

  return (
    <>
      <FileList
        aria-label={t("attachments.listLabel")}
        empty={<p>{t("attachments.empty")}</p>}
        compact
        disabled={disabled}
        files={documents.map((d) => ({
          id: d.id,
          name: d.name,
          sizeBytes: d.sizeBytes,
          mimeType: "application/pdf",
          status: "ready" as const,
          statusLabel: " ", // a document in the list is simply there: no "Ready" on every row
        }))}
        formatActionLabel={(action, name) =>
          t(action === "remove" ? "action.delete" : `action.${action}`, {
            name,
          })
        }
        onPreview={(id) => setPreviewing(find(id))}
        onDownload={(id) => {
          const link = Object.assign(document.createElement("a"), {
            href: `/api/documents/${id}/content?download=1`,
            download: find(id).name,
          });
          link.click();
        }}
        onRemove={onDelete ? (id) => setAsking(find(id)) : undefined}
      />
      {previewing && (
        <PdfPreviewDialog
          open
          documentId={previewing.id}
          name={previewing.name}
          size={previewing.sizeBytes}
          onClose={() => setPreviewing(null)}
        />
      )}
      <Modal
        open={asking !== null}
        onClose={() => !working && setAsking(null)}
        role="alertdialog"
        size="sm"
        status="warning"
        title={t("confirm.delete.title")}
        description={
          asking ? (
            <span className="attachment-list__item__delete">
              {t("confirm.delete.body", { name: asking.name })}
            </span>
          ) : undefined
        }
        actions={
          <>
            <Button
              variant="secondary"
              onClick={() => setAsking(null)}
              disabled={working}
              data-autofocus
            >
              {t("confirm.cancel")}
            </Button>
            <Button variant="primary" onClick={confirm} loading={working}>
              {t("confirm.delete.go")}
            </Button>
          </>
        }
      />
    </>
  );
}
