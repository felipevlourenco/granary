"use client";

import { useTranslations } from "next-intl";
import { type ComponentProps, type ReactNode, useState } from "react";
import { AttachmentIndicator, Popover } from "tintora";
import { AttachmentList, type AttachedDocument } from "./attachment-list";
import "./attachment-popover.scss";

interface Props {
  documents: AttachedDocument[];
  /** What the documents belong to, for the popover's name: "Vodafone March". */
  subject: string;
  onDelete?: (id: string) => void | Promise<void>;
  size?: "small" | "medium";
  /** What follows the list inside the popover (an "Add" action). Keep anything stateful outside: the popover's content goes when it closes. */
  children?: ReactNode;
  /** Passed to the paperclip button: a table's cell cursor (`data-cell`, `tabIndex`, `onFocus`). */
  triggerProps?: Omit<ComponentProps<typeof AttachmentIndicator>, "count"> & { "data-cell"?: string };
}

/**
 * T188: the paperclip and its count for a row or a card. Hovering shows the file names (a native `title`: a Tintora Tooltip around
 * the trigger left the popover with no anchor, T189); a click, a tap or Enter opens the list in a popover, where everything is a real
 * button. Nothing is fetched until it opens, and no PDF until a Preview is pressed.
 */
export function AttachmentPopover({ documents, subject, onDelete, size = "small", children, triggerProps }: Props) {
  const t = useTranslations("documents.attachments");
  const [open, setOpen] = useState(false);
  const names = documents.slice(0, 3).map((d) => d.name).join(", ") + (documents.length > 3 ? ` +${documents.length - 3}` : "");
  const trigger = <AttachmentIndicator {...triggerProps} data-attached={documents.length || undefined} title={names || undefined} count={documents.length} size={size} variant="ghost" showEmpty label={(n) => `${t("indicator", { count: n })}, ${subject}`} onClick={() => setOpen((o) => !o)} />;
  return (
    <Popover className="attachment-popover" open={open} onOpenChange={setOpen} title={t("title", { subject })} trigger={trigger}>
      <AttachmentList documents={documents} onDelete={onDelete} />
      {children}
    </Popover>
  );
}
