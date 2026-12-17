/** The keys of each page, as the "Atalhos" panel lists them. "mod" is ⌘ on a Mac and Ctrl elsewhere. */
export interface Shortcut {
  keys: string[]; // alternatives, e.g. ["Enter", "F2"]
  does: string; // a key of the "shortcuts" messages, as are the key names "type" and "doubleClick"
}

const cursor: Shortcut[] = [
  { keys: ["←", "↑", "→", "↓"], does: "move" },
  { keys: ["Enter", "F2"], does: "edit" },
  { keys: ["type"], does: "replace" },
  { keys: ["Enter"], does: "saveStay" },
  { keys: ["Tab"], does: "saveRight" },
  { keys: ["Esc"], does: "cancel" },
  { keys: ["doubleClick"], does: "editCell" },
];

export const SHORTCUTS = {
  transactions: [
    ...cursor,
    { keys: ["Enter"], does: "entrySave" },
    { keys: ["Tab"], does: "acceptSuggestion" },
    { keys: ["←", "→"], does: "month" },
  ],
  budget: [
    ...cursor,
    { keys: ["⌫"], does: "clear" },
    { keys: ["Shift+F2"], does: "note" },
    { keys: ["mod+R"], does: "repeat" },
    { keys: ["mod+V"], does: "paste" },
    { keys: ["mod+Z"], does: "undo" },
    { keys: ["←"], does: "group" },
  ],
} satisfies Record<string, Shortcut[]>;

export type ShortcutPage = keyof typeof SHORTCUTS;

/** "mod+R" → "⌘R" on a Mac, "Ctrl+R" elsewhere. */
export function keyLabel(key: string, mac: boolean): string {
  return key.startsWith("mod+") ? (mac ? "⌘" : "Ctrl+") + key.slice(4) : key;
}
