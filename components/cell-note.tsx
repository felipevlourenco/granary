"use client";

import { useTranslations } from "next-intl";
import { type KeyboardEvent, useEffect, useEffectEvent, useLayoutEffect, useRef } from "react";
import { Button, Textarea } from "tintora";
import "./cell-note.scss";

export const NOTE_WIDTH = 304; // px, the editor's (cell-note.css), for placing it beside its cell
const MAX_NOTE = 500; // saveBudgetNote's limit

/** A popover of our own at a point of the screen, kept inside the window; `onOutside` runs on a press elsewhere. */
function useFloating<T extends HTMLElement>(x: number, y: number, onOutside: () => void) {
  const ref = useRef<T>(null);
  const outside = useEffectEvent(onOutside);
  // popover="manual", not "auto": the release of the right click that opened it would dismiss an auto one.
  useLayoutEffect(() => {
    const box = ref.current!;
    if (!box.matches(":popover-open")) box.showPopover();
    box.style.left = `${Math.max(8, Math.min(x, window.innerWidth - box.offsetWidth - 8))}px`;
    box.style.top = `${Math.max(8, Math.min(y, window.innerHeight - box.offsetHeight - 8))}px`;
    const first = box.querySelector<HTMLElement>("[data-autofocus]");
    first?.focus();
    if (first instanceof HTMLTextAreaElement) first.setSelectionRange(first.value.length, first.value.length);
  }, [x, y]);
  useEffect(() => {
    const press = (event: PointerEvent) => {
      if (!ref.current!.contains(event.target as Node)) outside();
    };
    document.addEventListener("pointerdown", press, true);
    return () => document.removeEventListener("pointerdown", press, true);
  }, []);
  return ref;
}

interface MenuProps {
  x: number;
  y: number;
  label: string;
  items: { label: string; run: () => void; destructive?: boolean }[];
  onClose: (refocus: boolean) => void;
}

/** The right-click menu of a cell: arrows move, Escape, Tab and a press elsewhere close it. It opens at a point, which Tintora's `Menu` (it needs a button) can't do, so it wears Tintora's menu classes. */
export function CellMenu({ x, y, label, items, onClose }: MenuProps) {
  const ref = useFloating<HTMLDivElement>(x, y, () => onClose(false));
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (step) {
      const all = [...ref.current!.querySelectorAll<HTMLElement>("[role='menuitem']")];
      all[(all.indexOf(document.activeElement as HTMLElement) + step + all.length) % all.length].focus();
    } else if (event.key === "Escape" || event.key === "Tab") onClose(true);
    else return;
    event.preventDefault();
  };
  return (
    <div ref={ref} popover="manual" role="menu" aria-label={label} className="cell-menu tintora-menu on-card" onKeyDown={onKeyDown} onContextMenu={(e) => e.preventDefault()}>
      {items.map((item, i) => (
        <button
          key={item.label}
          type="button"
          role="menuitem"
          tabIndex={-1}
          className={item.destructive ? "tintora-menu__item tintora-menu__item--destructive" : "tintora-menu__item"}
          data-autofocus={i === 0 || undefined}
          onClick={item.run}
          onMouseEnter={(event) => event.currentTarget.focus()}
        >
          <span className="tintora-menu__label">{item.label}</span>
        </button>
      ))}
    </div>
  );
}

interface EditorProps {
  x: number;
  y: number;
  label: string;
  text: string;
  onSave: (text: string, refocus: boolean) => void;
  onCancel: () => void;
  onDelete?: () => void; // when the cell has a note
}

/** The note's box beside its cell: ⌘/Ctrl+Enter, Tab out or a press elsewhere saves, Escape cancels. */
export function NoteEditor({ x, y, label, text, onSave, onCancel, onDelete }: EditorProps) {
  const t = useTranslations("budget");
  const closed = useRef(false); // a press elsewhere, then the blur it causes: act once
  const ref = useFloating<HTMLFormElement>(x, y, () => save(false));
  function save(refocus: boolean) {
    if (closed.current) return;
    closed.current = true;
    onSave(ref.current!.querySelector("textarea")!.value, refocus);
  }
  return (
    <form
      ref={ref}
      popover="manual"
      className="note-editor on-card"
      onSubmit={(event) => {
        event.preventDefault();
        save(true);
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          closed.current = true;
          onCancel();
        } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          save(true);
        }
      }}
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) save(false);
      }}
    >
      <Textarea label={label} defaultValue={text} maxLength={MAX_NOTE} rows={4} data-autofocus />
      <div className="note-editor__actions">
        {onDelete && (
          <Button type="button" variant="secondary" size="small" className="note-editor__delete" onClick={onDelete}>
            {t("deleteNote")}
          </Button>
        )}
        <Button
          type="button"
          variant="secondary"
          size="small"
          onClick={() => {
            closed.current = true;
            onCancel();
          }}
        >
          {t("cancel")}
        </Button>
        <Button type="submit" variant="primary" size="small">
          {t("saveNote")}
        </Button>
      </div>
    </form>
  );
}
