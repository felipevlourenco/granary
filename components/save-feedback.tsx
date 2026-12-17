"use client";

import { useEffect, useState } from "react";
import "./save-feedback.scss";

const HIGHLIGHT_MS = 600;
type Notice = { text: string; sequence: number };

export function useSaveFeedback() {
  const [notice, setNotice] = useState<Notice>();
  const [savedRows, setSavedRows] = useState<ReadonlySet<number>>(() => new Set());

  const announce = (text: string, rows: number[] = []) => {
    setNotice((current) => ({ text, sequence: (current?.sequence ?? 0) + 1 }));
    if (rows.length) setSavedRows((current) => new Set([...current, ...rows]));
  };

  useEffect(() => {
    if (!savedRows.size) return;
    const timeout = setTimeout(() => {
      setSavedRows((current) => (current === savedRows ? new Set() : current));
    }, HIGHLIGHT_MS);
    return () => clearTimeout(timeout);
  }, [savedRows]);

  return { announce, notice, savedRows };
}

export function SaveStatus({ notice }: { notice?: Notice }) {
  return (
    <div className="visually-hidden" role="status" aria-live="polite" aria-atomic="true">
      {notice && <span key={notice.sequence}>{notice.text}</span>}
    </div>
  );
}
