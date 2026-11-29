/* eslint-disable @typescript-eslint/no-require-imports -- Local CLI using the application TS pipeline. */
require("../tests/helpers/register-ts.cjs");
const fs = require("node:fs");
const crypto = require("node:crypto");
const { extractInvoicePages } = require("../src/lib/invoice-pdf.ts");
const { parseInvoiceTable } = require("../src/lib/invoice-table.ts");

(async () => {
  const filename = process.argv[2];
  if (!filename) throw new Error("Usage: node scripts/audit-invoice-pdf.cjs original.pdf");
  const bytes = fs.readFileSync(filename);
  const pages = await extractInvoicePages(bytes);
  const parsed = parseInvoiceTable(pages);
  const scopes = [...new Set(parsed.sourceRows.map(row => JSON.stringify([row.driverName,row.vehicleType])))];
  const report = scopes.map(scope => {
    const [driverName,vehicleType] = JSON.parse(scope);
    const result = parseInvoiceTable(pages,{driverName,vehicleType});
    return {driverName,vehicleType,routes:result.ileKolek,orders:result.ileZlecen,routesNet:result.kolkaNetto,
      ordersNet:result.zleceniaNetto,net:result.netto,gross:result.brutto,km:result.sumaKm,
      review:result.reviewRows.length,rows:result.includedRows.map(row=>({id:row.orderNumber,date:row.date,cost:row.cost,page:row.source?.page}))};
  });
  console.log(JSON.stringify({invoice:parsed.invoiceNumber,sha256:crypto.createHash("sha256").update(bytes).digest("hex"),
    parser:parsed.parserVersion,document:parsed.documentCheck,drivers:report},null,2));
  if(!parsed.documentCheck.matched || parsed.reviewRows.length) process.exitCode=1;
})().catch(err=>{ console.error(err); process.exitCode=1; });
