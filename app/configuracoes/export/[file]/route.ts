import { getTranslations } from "next-intl/server";
import { requireUser } from "@/lib/auth";
import { toCsv } from "@/lib/csv";
import { getDb } from "@/lib/db/client";
import { getExport, isExportKind } from "@/lib/domain/export";
import { currentLocale } from "@/lib/locale";

const NO_STORE = { "Cache-Control": "no-store" };

/** T115: one CSV of the active local profile across all years. */
export async function GET(_: Request, { params }: RouteContext<"/configuracoes/export/[file]">) {
  const kind = (await params).file.replace(/\.csv$/, "");
  const db = getDb();
  if (!isExportKind(kind) || !db) return new Response(null, { status: 404, headers: NO_STORE });
  const locale = await currentLocale();
  const t = await getTranslations("export");
  const { columns, rows } = await getExport(db, await requireUser(), kind, locale);
  const csv = toCsv(columns.map((key) => t(`columns.${key}`)), rows, locale);
  return new Response(csv, {
    headers: { ...NO_STORE, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="granary-${t(`files.${kind}`)}.csv"` },
  });
}
