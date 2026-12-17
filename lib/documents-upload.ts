// T188: what the browser does to put one PDF in storage, as plain functions (no React, no DOM beyond fetch and crypto) so the
// states and the failures can be tested. The server decides what is acceptable (T186): these checks are a convenience.

export type UploadStatus = "queued" | "uploading" | "processing" | "ready" | "error" | "cancelled";

/** The reasons an upload can fail: the server's own words (T186) plus the network's. Each is a key of "documents.errors". */
export type UploadError =
  | "invalid_filename" | "invalid_size" | "too_large" | "invalid_checksum" | "quota" | "too_many_pending" | "rate_limited" | "not_available"
  | "size" | "checksum" | "not_pdf" | "truncated" | "encrypted" | "active_content"
  | "not_uploaded" | "expired" | "storage_failed" | "network" | "unknown";

const KNOWN = new Set<string>([
  "invalid_filename", "invalid_size", "too_large", "invalid_checksum", "quota", "too_many_pending", "rate_limited", "not_available",
  "size", "checksum", "not_pdf", "truncated", "encrypted", "active_content", "not_uploaded", "expired", "storage_failed",
]);
/** Failures that a second try cannot fix: the file itself is the problem. */
const FINAL = new Set<UploadError>(["invalid_filename", "invalid_size", "too_large", "quota", "size", "checksum", "not_pdf", "truncated", "encrypted", "active_content"]);
export const canRetry = (error: UploadError | undefined) => error === undefined || !FINAL.has(error);

export interface UploadItem {
  id: string; // local, stable: keys the row
  name: string;
  size: number;
  status: UploadStatus;
  progress?: number; // 0-100, while uploading
  documentId?: string; // once the server has made it
  error?: UploadError;
}

export type UploadAction =
  | { type: "add"; items: UploadItem[] }
  | { type: "status"; id: string; status: UploadStatus; documentId?: string }
  | { type: "progress"; id: string; progress: number }
  | { type: "fail"; id: string; error: UploadError; documentId?: string }
  | { type: "remove"; id: string };

/** The list's state transitions. A finished row (ready, cancelled) never goes back; a progress report never revives a stopped one. */
export function uploadReducer(items: UploadItem[], action: UploadAction): UploadItem[] {
  const change = (id: string, patch: (item: UploadItem) => Partial<UploadItem>) => items.map((item) => (item.id === id ? { ...item, ...patch(item) } : item));
  switch (action.type) {
    case "add":
      return [...items, ...action.items];
    case "remove":
      return items.filter((item) => item.id !== action.id);
    case "progress":
      return change(action.id, (item) => (item.status === "uploading" ? { progress: Math.max(0, Math.min(100, Math.round(action.progress))) } : {}));
    case "status":
      return change(action.id, (item) => {
        if (item.status === "ready" || (item.status === "cancelled" && action.status !== "queued")) return {};
        return { status: action.status, error: undefined, progress: action.status === "uploading" ? 0 : undefined, documentId: action.documentId ?? item.documentId };
      });
    case "fail":
      return change(action.id, (item) => (item.status === "ready" || item.status === "cancelled" ? {} : { status: "error", error: action.error, progress: undefined, documentId: action.documentId ?? item.documentId }));
  }
}

export const hasPending = (items: UploadItem[]) => items.some((item) => item.status === "queued" || item.status === "uploading" || item.status === "processing");

export interface Authorization {
  method: "PUT";
  url: string;
  headers: Record<string, string>;
}

export interface UploadDeps {
  fetch: typeof fetch;
  /** Sends the bytes to the authorization's URL, reporting progress (0-100). Rejects with an AbortError when `signal` fires. */
  put: (upload: Authorization, file: Blob, signal: AbortSignal, onProgress: (percent: number) => void) => Promise<void>;
  sha256: (file: Blob) => Promise<string>;
}

export type UploadResult = { ok: true; documentId: string } | { ok: false; error: UploadError; documentId?: string; aborted?: boolean };

const errorOf = async (response: Response): Promise<UploadError> => {
  const body = (await response.json().catch(() => null)) as { error?: unknown; why?: unknown } | null;
  const word = body?.error === "rejected" ? body.why : body?.error;
  return typeof word === "string" && KNOWN.has(word) ? (word as UploadError) : response.status >= 500 ? "storage_failed" : "unknown";
};

const isAbort = (error: unknown) => error instanceof DOMException && error.name === "AbortError";

/**
 * One file, end to end: checksum, ask the server (it reserves quota and answers a single-object authorization), PUT the bytes
 * straight to storage, then ask the server to check them. The same `clientRef` makes a retry reuse the document the first try made.
 * `onStatus` hears each step, `onProgress` the bytes.
 */
export async function uploadDocument(
  file: File,
  clientRef: string,
  deps: UploadDeps,
  signal: AbortSignal,
  on: { onStatus: (status: UploadStatus, documentId?: string) => void; onProgress: (percent: number) => void },
): Promise<UploadResult> {
  let documentId: string | undefined;
  try {
    on.onStatus("uploading");
    const sha256 = await deps.sha256(file);
    const started = await deps.fetch("/api/documents/uploads", {
      method: "POST", headers: { "Content-Type": "application/json" }, signal,
      body: JSON.stringify({ filename: file.name, size: file.size, sha256, clientRef }),
    });
    if (!started.ok) return { ok: false, error: await errorOf(started) };
    const { id, state, upload } = (await started.json()) as { id: string; state: "pending" | "ready"; upload: Authorization };
    if (state === "ready") return { ok: true, documentId: id };
    documentId = id;
    on.onStatus("uploading", id);
    await deps.put(upload, file, signal, on.onProgress);

    on.onStatus("processing", id);
    const done = await deps.fetch(`/api/documents/${id}/complete`, { method: "POST", signal });
    if (!done.ok) return { ok: false, error: await errorOf(done), documentId };
    return { ok: true, documentId: id };
  } catch (error) {
    if (isAbort(error) || signal.aborted) return { ok: false, error: "network", documentId, aborted: true };
    return { ok: false, error: "network", documentId };
  }
}

/** Takes an abandoned or removed upload off the server (best effort: the sweep removes what this misses). */
export async function discardDocument(documentId: string, doFetch: typeof fetch = fetch): Promise<void> {
  await doFetch(`/api/documents/${documentId}`, { method: "DELETE" }).catch(() => undefined);
}

export const browserDeps = (): UploadDeps => ({
  fetch: (input, init) => fetch(input, init),
  sha256: async (file) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer()))].map((b) => b.toString(16).padStart(2, "0")).join(""),
  // XMLHttpRequest, because fetch cannot report how much of an upload has gone.
  put: (upload, file, signal, onProgress) =>
    new Promise<void>((resolve, reject) => {
      const request = new XMLHttpRequest();
      request.open(upload.method, upload.url);
      for (const [name, value] of Object.entries(upload.headers)) request.setRequestHeader(name, value);
      request.upload.onprogress = (event) => event.lengthComputable && onProgress((event.loaded / event.total) * 100);
      request.onload = () => (request.status >= 200 && request.status < 300 ? resolve() : reject(new Error("put")));
      request.onerror = () => reject(new Error("put"));
      request.onabort = () => reject(new DOMException("aborted", "AbortError"));
      signal.addEventListener("abort", () => request.abort(), { once: true });
      if (signal.aborted) return request.abort();
      request.send(file);
    }),
});
