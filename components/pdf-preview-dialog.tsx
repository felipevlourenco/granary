"use client";

import { useEffect, useRef, useState } from "react";
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from "pdfjs-dist";
import { useTranslations } from "next-intl";
import { Button, FilePreview } from "tintora";
import "./pdf-preview-dialog.scss";

interface Props {
  open: boolean;
  documentId: string;
  name: string;
  size?: number;
  onClose: () => void;
}

const sizeText = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`);

function PdfPages({ src, name }: { src: string; name: string }) {
  const t = useTranslations("documents.preview");
  const canvas = useRef<HTMLCanvasElement>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy>();
  const [page, setPage] = useState(1);
  const [drawn, setDrawn] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let disposed = false;
    let task: PDFDocumentLoadingTask | undefined;
    async function load() {
      const library = await import("pdfjs-dist");
      if (disposed) return;
      const assets = "/_granary/pdf/";
      library.GlobalWorkerOptions.workerSrc = assets + "pdf.worker.min.mjs";
      task = library.getDocument({
        url: src,
        cMapUrl: assets + "cmaps/",
        standardFontDataUrl: assets + "standard_fonts/",
        iccUrl: assets + "iccs/",
        enableXfa: false,
        useWasm: false,
        disableRange: true,
        maxImageSize: 16_000_000,
      });
      const book = await task.promise;
      if (!disposed) setPdf(book);
    }
    void load().catch(() => { if (!disposed) setFailed(true); });
    return () => {
      disposed = true;
      void task?.destroy().catch(() => {});
    };
  }, [src]);

  useEffect(() => {
    const target = canvas.current;
    if (!pdf || !target) return;
    let disposed = false;
    let render: RenderTask | undefined;
    async function draw(book: PDFDocumentProxy, element: HTMLCanvasElement) {
      const selected = await book.getPage(page);
      if (disposed) return;
      const { width, height } = selected.getViewport({ scale: 1 });
      const viewport = selected.getViewport({ scale: Math.min(2, 1400 / width, 1800 / height) });
      element.width = Math.max(1, Math.ceil(viewport.width));
      element.height = Math.max(1, Math.ceil(viewport.height));
      render = selected.render({ canvas: element, viewport, annotationMode: 0 });
      await render.promise;
      if (!disposed) setDrawn(page);
    }
    void draw(pdf, target).catch(() => { if (!disposed) setFailed(true); });
    return () => {
      disposed = true;
      render?.cancel();
    };
  }, [page, pdf]);

  return (
    <div className="pdf-preview">
      {pdf && pdf.numPages > 1 && (
        <div className="pdf-preview__controls">
          <Button size="small" variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>{t("previous")}</Button>
          <span aria-live="polite">{t("page", { page, total: pdf.numPages })}</span>
          <Button size="small" variant="secondary" disabled={page >= pdf.numPages} onClick={() => setPage(page + 1)}>{t("next")}</Button>
        </div>
      )}
      {failed ? <p role="status">{t("fallback")}</p> : drawn !== page && <p role="status">{t("loading")}</p>}
      <canvas ref={canvas} hidden={failed || drawn !== page} aria-label={t("label", { name })} role="img" />
    </div>
  );
}

export function PdfPreviewDialog({ open, documentId, name, size, onClose }: Props) {
  const t = useTranslations("documents.preview");
  const src = `/api/documents/${documentId}/content`;
  useEffect(() => {
    if (!open) return;
    // A disabled page control can leave focus on the document while the preview is open.
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      event.preventDefault();
      onClose();
    };
    document.addEventListener("keydown", closeOnEscape, true);
    return () => document.removeEventListener("keydown", closeOnEscape, true);
  }, [open, onClose]);

  return (
    <FilePreview
      open={open}
      onClose={onClose}
      title={name}
      meta={size ? `PDF · ${sizeText(size)}` : "PDF"}
      closeLabel={t("close")}
      previewLabel={t("label", { name })}
      actions={
        <Button as="a" variant="secondary" size="small" href={`${src}?download=1`} download={name}>
          {t("download")}
        </Button>
      }
    >
      {open && <PdfPages key={src} src={src} name={name} />}
    </FilePreview>
  );
}
