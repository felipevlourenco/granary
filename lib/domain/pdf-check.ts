import { createHash } from "node:crypto";

export type PdfRefusal = "size" | "checksum" | "not_pdf" | "truncated" | "encrypted" | "active_content";

const latin1 = (bytes: Uint8Array) => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length).toString("latin1");

/**
 * T186: what the completion step requires of the uploaded bytes, in one bounded pass (no parser, so no parser to attack):
 * the declared size and sha256, the `%PDF-` signature, an end-of-file marker with its xref pointer, and none of the markers
 * of an encrypted file or of active content. A PDF that hides those inside compressed object streams is not seen by this:
 * the viewer's own sandbox is the second line (ADR for T186), and a malware scanner can be added behind the `scanning` state.
 * Returns why the file is refused, or null.
 */
export function pdfRefusal(bytes: Uint8Array, declared: { size: number; sha256: string }): PdfRefusal | null {
  if (bytes.length !== declared.size) return "size";
  if (createHash("sha256").update(bytes).digest("hex") !== declared.sha256) return "checksum";
  const text = latin1(bytes);
  if (!text.slice(0, 1024).includes("%PDF-")) return "not_pdf";
  const tail = text.slice(-2048);
  if (!tail.includes("%%EOF") || !tail.includes("startxref")) return "truncated";
  if (/\/Encrypt\b/.test(text)) return "encrypted";
  if (/\/(JavaScript|Launch)(?![A-Za-z0-9])|\/JS(?![A-Za-z0-9])/.test(text)) return "active_content";
  return null;
}
