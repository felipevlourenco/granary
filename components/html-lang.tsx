"use client";

import { useEffect } from "react";

// The root layout is a static shell, so it cannot know the language: <html lang> starts as the default and this sets the real one.
export function HtmlLang({ locale }: { locale: string }) {
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);
  return null;
}
