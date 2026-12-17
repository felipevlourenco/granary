"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { FileList, type FileItemData, FileUpload, ProgressBar, Toast } from "tintora";
import { canRetry, type UploadItem } from "../lib/documents-upload";
import { PdfPreviewDialog } from "./pdf-preview-dialog";
import { useDocumentUpload } from "./use-document-upload";

interface Props {
  /** Called when a file is ready (the server has checked it). Resolve `true` if it was attached, and its row leaves the list. */
  onUploaded?: (documentId: string, name: string) => void | boolean | Promise<void | boolean>;
  onRemoved?: (documentId: string) => void;
  /** The server's per-file limit, in bytes, for the hint and the picker's own check. */
  maxBytes: number;
  disabled?: boolean;
  /** True when a ready file waits for a save to be attached (shows "attaches when you save"). */
  attachLater?: boolean;
  /** Tells whether any file is still on its way (a form can hold its Save back). */
  onBusyChange?: (busy: boolean) => void;
}

/**
 * T188: choose or drop PDFs, see each one go up (progress, checking, ready, failed, cancelled), and cancel, retry or remove it.
 * The checks here are a convenience: the server decides. Nothing is a drag-only action (there is a Browse button).
 */
export function DocumentUploadField({ onUploaded, onRemoved, maxBytes, disabled, attachLater, onBusyChange }: Props) {
  const t = useTranslations("documents");
  const [toast, setToast] = useState<{ key: number; status: "success" | "error"; text: string }>();
  // Each file that finishes is told with a toast, whether it stays in the list or goes straight onto what the dialog is for.
  const { items, add, cancel, retry, remove, busy } = useDocumentUpload({
    onUploaded,
    onRemoved,
    onResult: (result) =>
      setToast({
        key: Date.now(),
        status: result.ok ? "success" : "error",
        text: result.ok ? t("upload.done", { name: result.name }) : t("upload.failed", { name: result.name, reason: t(`errors.${result.error}` as never) }),
      }),
  });
  useEffect(() => onBusyChange?.(busy), [busy, onBusyChange]);
  const [previewing, setPreviewing] = useState<UploadItem | null>(null);
  const [problem, setProblem] = useState<string>();

  const row = (item: UploadItem): FileItemData => ({
    id: item.id,
    name: item.name,
    sizeBytes: item.size,
    mimeType: "application/pdf",
    status: item.status,
    progress: item.progress,
    typeLabel: item.status === "ready" && attachLater ? `PDF · ${t("readyPending")}` : undefined, // a ready row shows no status line, so the note rides on the type
    errorMessage: item.error ? t(`errors.${item.error}`) : undefined,
  });
  const find = (id: string) => items.find((item) => item.id === id)!;

  return (
    <div className="document-upload">
      <FileUpload
        label={t("upload.label")}
        description={t("upload.hint", { size: Math.round(maxBytes / (1024 * 1024)) })}
        accept="application/pdf,.pdf"
        multiple
        maxSize={maxBytes}
        maxFiles={10}
        disabled={disabled}
        browseLabel={t("upload.browse")}
        dropLabel={t("upload.drop")}
        orLabel={t("upload.or")}
        error={problem}
        formatRejection={({ file, reason }) => t(`rejected.${reason}`, { name: file.name })}
        onFilesSelected={(files) => {
          setProblem(undefined);
          add(files);
        }}
        onFilesRejected={(rejections) => setProblem(rejections.map(({ file, reason }) => t(`rejected.${reason}`, { name: file.name })).join(" "))}
      />
      <div role="status" aria-live="polite" className="document-upload-status">
        {busy ? t("upload.working") : null}
      </div>
      {items.map((item) => (
        <div key={item.id} className="document-upload__item">
          <FileList
            aria-label={t("upload.listLabel")}
            files={[row(item)]}
            compact
            disabled={disabled}
            statusLabels={{ queued: t("status.queued"), uploading: t("status.uploading"), processing: t("status.processing"), ready: t("status.ready"), error: t("status.error"), cancelled: t("status.cancelled") }}
            formatActionLabel={(action, name) => t(`action.${action}`, { name })}
            onCancel={cancel}
            // A file the server refused for what it is cannot be fixed by trying again: "retry" then clears the row, to choose another.
            onRetry={(id) => (canRetry(find(id).error) ? retry(id) : remove(id, find(id).documentId))}
            onRemove={(id) => remove(id, find(id).documentId)}
            onPreview={(id) => find(id).status === "ready" && setPreviewing(find(id))}
          />
          {/* Tintora draws the bar only while a file is on its way: a finished one keeps a full bar, so it reads as done and not as gone. */}
          {item.status === "ready" && <ProgressBar progress={100} aria-label={t("upload.complete", { name: item.name })} valueLabel={t("upload.completeValue")} />}
        </div>
      ))}
      {toast && (
        <Toast key={toast.key} status={toast.status} onDismiss={() => setToast(undefined)} dismissLabel={t("upload.dismiss")}>
          {toast.text}
        </Toast>
      )}
      {previewing?.documentId && <PdfPreviewDialog open documentId={previewing.documentId} name={previewing.name} size={previewing.size} onClose={() => setPreviewing(null)} />}
    </div>
  );
}
