import { NextIntlClientProvider } from "next-intl";
import { getLocale } from "next-intl/server";
import { HtmlLang } from "./html-lang";
import { RefreshOnFxUpdate } from "./fx-provider-setting";

/**
 * The local profile's language and messages for client components. The root
 * layout wraps this request-time provider in Suspense.
 */
export async function IntlProvider({ children }: { children: React.ReactNode }) {
  return (
    <NextIntlClientProvider>
      <HtmlLang locale={await getLocale()} />
      <RefreshOnFxUpdate />
      {children}
    </NextIntlClientProvider>
  );
}
