import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

const id = z.int32().positive();
const date = z.iso.date();
const bill = z.object({ id, cardId: id, month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) });
const graph = z.object({
  items: z.array(z.object({ bill, installment: id, amountCents: z.int32() })),
  payment: bill.nullable(),
  invoices: z.array(z.object({ invoiceId: id, allocatedCents: z.int32().min(0) })).max(100).default([]), // T187: what the transaction paid
});

const envelope = z.object({
  version: z.literal(1),
  purpose: z.literal("transaction-undo"),
  expiresAt: z.int().positive(),
  row: z.object({
    id, displayOrder: z.int().positive(), sourceNamespace: z.string().nullable(), sourceKey: z.string().nullable(),
    userId: z.string().min(1), date, description: z.string(), amountCents: z.int32(),
    categoryId: id, paymentMethodCode: z.string(), installments: z.int().min(1).max(48),
    fromAccountId: id.nullable(), toAccountId: id.nullable(), toAmountCents: id.nullable(),
  }),
  graph,
  references: z.object({
    category: z.object({ groupId: id, kind: z.enum(["income", "expense", "transfer"]), role: z.literal("card_bill_payment").nullable() }),
    method: z.object({ kind: z.enum(["spend", "income", "transfer", "card"]), fromAccountId: id.nullable(), toAccountId: id.nullable() }),
    accounts: z.array(z.object({
      id, currency: z.enum(["EUR", "BRL", "USD"]), type: z.enum(["account", "cash", "investment", "card"]), openingDate: date,
      trackingOnly: z.boolean(),
    })).max(2),
  }),
});

export type UndoSnapshot = Pick<z.infer<typeof envelope>, "row" | "graph" | "references">;

function signature(payload: string, key: string) {
  return createHmac("sha256", key).update("granaflow:transaction-undo:v1\0").update(payload).digest();
}

export function signUndo(snapshot: UndoSnapshot, seconds: number, key: string, now = Date.now()) {
  const validated = envelope.parse({ ...snapshot, version: 1, purpose: "transaction-undo", expiresAt: now + (seconds + 30) * 1000 });
  const payload = Buffer.from(JSON.stringify(validated)).toString("base64url");
  return `${payload}.${signature(payload, key).toString("base64url")}`;
}

export function verifyUndo(token: unknown, userId: string, key: string, now = Date.now()): UndoSnapshot | null {
  if (typeof token !== "string") return null;
  const [payload, mac, extra] = token.split(".");
  if (!payload || !mac || extra !== undefined || !/^[\w-]{43}$/.test(mac)) return null;
  const received = Buffer.from(mac, "base64url");
  if (received.toString("base64url") !== mac || !timingSafeEqual(received, signature(payload, key))) return null;
  try {
    const parsed = envelope.safeParse(JSON.parse(Buffer.from(payload, "base64url").toString("utf8")));
    if (parsed.success && parsed.data.row.userId === userId && now < parsed.data.expiresAt) {
      return { row: parsed.data.row, graph: parsed.data.graph, references: parsed.data.references };
    }
  } catch {
    // A malformed envelope must never reach the ledger.
  }
  return null;
}
