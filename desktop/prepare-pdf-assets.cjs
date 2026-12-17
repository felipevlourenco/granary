const { cpSync, mkdirSync } = require("node:fs");
const { dirname, join } = require("node:path");

const source = dirname(require.resolve("pdfjs-dist/package.json"));
const target = join(__dirname, "../public/_granary/pdf");
mkdirSync(target, { recursive: true });

for (const asset of ["build/pdf.worker.min.mjs", "cmaps", "standard_fonts", "iccs", "LICENSE"]) {
  cpSync(join(source, asset), join(target, asset.split("/").at(-1)), { recursive: true });
}
