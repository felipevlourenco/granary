import Image from "next/image";
import { Avatar } from "tintora";
import { GLYPHS, isGlyph } from "@/lib/glyphs";
import "./account-icon.css";

/** An account's mark: its bank's icon, else its glyph, else its initials (T128). Decorative: the name is next to it. */
export function AccountIcon({ name, bankIcon, glyph }: { name: string; bankIcon?: string | null; glyph?: string | null }) {
  if (bankIcon) return <Image className="account-icon" src={bankIcon} alt="" width={24} height={24} unoptimized />;
  if (isGlyph(glyph)) return <GlyphMark glyph={glyph} />;
  return <Avatar name={name} size="small" aria-hidden="true" />;
}

/** A glyph in its round chip, in the text colour of where it sits. */
export function GlyphMark({ glyph }: { glyph: keyof typeof GLYPHS }) {
  return (
    <span className="account-icon account-icon--glyph" aria-hidden="true">
      <svg viewBox="0 0 24 24" width={16} height={16} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
        <path d={GLYPHS[glyph]} />
      </svg>
    </span>
  );
}
