"use client";

import { useLocale, useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Select } from "tintora";
import { setLanguage } from "@/app/configuracoes/actions";
import { LOCALE_NAMES, LOCALES, type Locale } from "@/i18n/locales";

const OPTIONS = LOCALES.map((value) => ({ value, label: LOCALE_NAMES[value] }));

/** The language select of Configurações: it saves at once and refreshes, so the page reads in the new language. */
export function LanguageSetting() {
  const t = useTranslations("settings");
  const locale = useLocale() as Locale;
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Select
      aria-label={t("language")}
      options={OPTIONS}
      value={locale}
      disabled={pending}
      onValueChange={(value) =>
        start(async () => {
          await setLanguage(value);
          router.refresh();
        })
      }
    />
  );
}
