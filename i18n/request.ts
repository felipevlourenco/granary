import { getRequestConfig } from "next-intl/server";
import { currentLocale } from "@/lib/locale";

// The language is a per-person setting, not a route: next-intl asks here for it and its messages on every request.
export default getRequestConfig(async () => {
  const locale = await currentLocale();
  return { locale, messages: (await import(`../messages/${locale}.json`)).default };
});
