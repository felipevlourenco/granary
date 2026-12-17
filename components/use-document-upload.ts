"use client";

import { useCallback, useEffect, useReducer, useRef } from "react";
import { browserDeps, discardDocument, hasPending, type UploadDeps, type UploadItem, uploadDocument, uploadReducer } from "../lib/documents-upload";

interface Options {
  /** A file the server has checked and kept. Resolve `true` once it is attached to something: its row then leaves the list. */
  onUploaded?: (documentId: string, name: string) => void | boolean | Promise<void | boolean>;
  /** A row the person took away (its document is deleted on the server unless it was already attached). */
  onRemoved?: (documentId: string) => void;
  /** One file finished for good (kept by the server, or refused): the field tells the person. A cancel is not a result. */
  onResult?: (result: { ok: true; name: string } | { ok: false; name: string; error: string }) => void;
  maxParallel?: number;
  deps?: UploadDeps; // tests
}

/**
 * T188: the browser side of uploading PDFs: a list of rows (queued, uploading, processing, ready, error, cancelled), a few at a
 * time, with cancel, retry and remove. A retry reuses the file's `clientRef`, so the server hands back the document the first
 * try made. Leaving the page while something is in flight asks first.
 */
export function useDocumentUpload({ onUploaded, onRemoved, onResult, maxParallel = 2, deps }: Options = {}) {
  const [items, dispatch] = useReducer(uploadReducer, [] as UploadItem[]);
  const state = useRef(new Map<string, { file: File; clientRef: string; controller?: AbortController }>());
  const queue = useRef<string[]>([]);
  const running = useRef(0);
  const latest = useRef({ onUploaded, onRemoved, onResult });
  useEffect(() => {
    latest.current = { onUploaded, onRemoved, onResult };
  });
  const io = useRef<UploadDeps>(deps);
  io.current ??= browserDeps();

  const pumpAgain = useRef<() => void>(() => undefined);
  const pump = useCallback(() => {
    while (running.current < maxParallel && queue.current.length) {
      const id = queue.current.shift()!;
      const entry = state.current.get(id);
      if (!entry) continue;
      const controller = new AbortController();
      entry.controller = controller;
      running.current++;
      void uploadDocument(entry.file, entry.clientRef, io.current!, controller.signal, {
        onStatus: (status, documentId) => dispatch({ type: "status", id, status, documentId }),
        onProgress: (progress) => dispatch({ type: "progress", id, progress }),
      }).then(async (result) => {
        entry.controller = undefined;
        if (result.ok) {
          dispatch({ type: "status", id, status: "ready", documentId: result.documentId });
          latest.current.onResult?.({ ok: true, name: entry.file.name });
          if (await latest.current.onUploaded?.(result.documentId, entry.file.name)) {
            dispatch({ type: "remove", id });
            state.current.delete(id);
          }
        } else if (result.aborted) {
          dispatch({ type: "status", id, status: "cancelled" });
          if (result.documentId) void discardDocument(result.documentId);
        } else {
          dispatch({ type: "fail", id, error: result.error, documentId: result.documentId });
          latest.current.onResult?.({ ok: false, name: entry.file.name, error: result.error });
        }
      }).finally(() => {
        running.current--;
        pumpAgain.current();
      });
    }
  }, [maxParallel]);

  useEffect(() => {
    pumpAgain.current = pump;
  }, [pump]);

  const add = useCallback((files: File[]) => {
    const rows = files.map((file): UploadItem => ({ id: crypto.randomUUID(), name: file.name, size: file.size, status: "queued" }));
    rows.forEach((row, i) => state.current.set(row.id, { file: files[i], clientRef: crypto.randomUUID() }));
    dispatch({ type: "add", items: rows });
    queue.current.push(...rows.map((row) => row.id));
    pump();
  }, [pump]);

  const cancel = useCallback((id: string) => {
    queue.current = queue.current.filter((queued) => queued !== id);
    const entry = state.current.get(id);
    if (entry?.controller) entry.controller.abort();
    else dispatch({ type: "status", id, status: "cancelled" });
  }, []);

  const retry = useCallback((id: string) => {
    dispatch({ type: "status", id, status: "queued" });
    queue.current.push(id);
    pump();
  }, [pump]);

  /** Takes the row away and, if the server made a document for it that nothing holds, deletes it. */
  const remove = useCallback((id: string, documentId?: string) => {
    cancel(id);
    dispatch({ type: "remove", id });
    state.current.delete(id);
    if (documentId) {
      void discardDocument(documentId);
      latest.current.onRemoved?.(documentId);
    }
  }, [cancel]);

  const busy = hasPending(items);
  useEffect(() => {
    if (!busy) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [busy]);

  return { items, add, cancel, retry, remove, busy };
}
