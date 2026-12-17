import { useSyncExternalStore } from "react";

/**
 * The cell cursor shared by the tables (Lançamentos, and Orçamento's year grid later).
 * A cell is any element with `data-cell="<row>:<column>"` inside a `<tr>`; the cursor
 * is the focused cell, and exactly one cell of the table is a tab stop (roving tabindex).
 */
export type Move = "left" | "right" | "up" | "down" | "next" | "prev";

/** The cell `move` leads to from the cell `from`, or null at an edge (Tab then leaves the table). */
export function gridTarget(root: HTMLElement, from: string, move: Move): HTMLElement | null {
  const rows = [...root.querySelectorAll("tr")].map((tr) => [...tr.querySelectorAll<HTMLElement>("[data-cell]")]).filter((row) => row.length);
  const r = rows.findIndex((row) => row.some((cell) => cell.dataset.cell === from));
  if (r < 0) return null;
  const row = rows[r];
  const c = row.findIndex((cell) => cell.dataset.cell === from);
  if (move === "left") return row[c - 1] ?? null;
  if (move === "right") return row[c + 1] ?? null;
  if (move === "next") return row[c + 1] ?? rows[r + 1]?.[0] ?? null;
  if (move === "prev") return row[c - 1] ?? rows[r - 1]?.at(-1) ?? null;
  const other = rows[move === "up" ? r - 1 : r + 1];
  if (!other) return null;
  const column = from.slice(from.indexOf(":") + 1);
  // The same column, or the nearest one when that row lacks it (no parcelas line).
  return other.find((cell) => cell.dataset.cell?.endsWith(`:${column}`)) ?? other[Math.min(c, other.length - 1)];
}

const MOVES: Record<string, Move> = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };

/** Arrow keys and Tab on a focused cell move the cursor; false when the key isn't one, or at an edge. */
export function moveCursor(event: React.KeyboardEvent<HTMLElement>): boolean {
  const target = event.target as HTMLElement;
  const from = target.dataset.cell;
  if (target instanceof HTMLInputElement) return false; // a text field keeps its own arrows and Tab
  if (!from || event.altKey || event.ctrlKey || event.metaKey) return false;
  const move = MOVES[event.key] ?? (event.key === "Tab" ? (event.shiftKey ? "prev" : "next") : undefined);
  const to = move && gridTarget(event.currentTarget, from, move);
  if (!to) return false;
  event.preventDefault();
  to.focus();
  return true;
}

const WIDE = "(min-width: 900px)"; // the grid is for a keyboard and a wide screen; narrower keeps tap-to-edit

/** True from about 900 px wide (false while rendering on the server). */
export function useWideScreen(): boolean {
  return useSyncExternalStore(
    (notify) => {
      const query = matchMedia(WIDE);
      query.addEventListener("change", notify);
      return () => query.removeEventListener("change", notify);
    },
    () => matchMedia(WIDE).matches,
    () => false,
  );
}
