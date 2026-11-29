// Usage: node scripts/capture-invoice-fixture.cjs <original.pdf> <fixture.json>
/* eslint-disable @typescript-eslint/no-require-imports -- Standalone CommonJS diagnostic tool. */
require("../tests/helpers/register-ts.cjs");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { extractInvoicePages } = require("../src/lib/invoice-pdf.ts");
const { parseInvoicePDF } = require("../src/lib/invoice.ts");

(async () => {
  const [source, destination] = process.argv.slice(2);
  if (!source || !destination) throw new Error("Provide source PDF and destination JSON");
  const bytes = fs.readFileSync(source);
  const pages = await extractInvoicePages(bytes);
  const lines = [];
  for (const page of pages) {
    const byY = new Map();
    for (const item of page.items) {
      const y = Math.round(item.y);
      if (!byY.has(y)) byY.set(y, []);
      byY.get(y).push(item);
    }
    for (const y of [...byY.keys()].sort((a, b) => b - a)) {
      lines.push(byY.get(y).sort((a, b) => a.x - b.x).map(i => i.text).join(" "));
    }
  }
  const legacy = parseInvoicePDF(lines.join("\n"), true);
  const fixture = {
    source: path.basename(source), sha256: crypto.createHash("sha256").update(bytes).digest("hex"),
    pages,
    legacy: {
      ileKolek: legacy.ileKolek, ileZlecen: legacy.ileZlecen,
      netto: legacy.netto, brutto: legacy.brutto, sumaKm: legacy.sumaKm,
      missingRow: legacy.rejectedRows.find(r => r.orderNumber.startsWith("62407/")),
    },
  };
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(destination, JSON.stringify(fixture, null, 2), { flag: "wx" });
  console.log(JSON.stringify({ source: fixture.source, sha256: fixture.sha256, pages: pages.length, legacy: fixture.legacy }, null, 2));
})().catch(err => { console.error(err); process.exitCode = 1; });
