/* eslint-disable @typescript-eslint/no-require-imports -- Offline and read-only audit CLI. */
const path = require("node:path");
const fs = require("node:fs");
const Module = require("node:module");
const { execFileSync } = require("node:child_process");
const ts = require("typescript");
require("../tests/helpers/register-ts.cjs");

const baseline = "5b7b14b5d66dc48fff220a4746df2532c618cf43";
const root = path.join(__dirname, "..");

// All transitive finance imports for "before" must come from the same release.
function historicalReader() {
  const cache = new Map();
  return function load(name) {
    if (!/^src\/lib\/[\w/-]+$/.test(name)) throw Error("Nieobsługiwany moduł historyczny.");
    if (cache.has(name)) return cache.get(name).exports;
    const file = name + ".ts";
    const source = execFileSync("git", ["show", baseline + ":" + file], { cwd: root, encoding: "utf8" });
    const mod = new Module(file);
    cache.set(name, mod);
    mod.require = id => {
      if (id.startsWith("./") || id.startsWith("../")) return load(path.posix.join(path.posix.dirname(name), id));
      if (Module.isBuiltin(id)) return require(id);
      throw Error("Nieznana zależność historycznego kalkulatora: " + id);
    };
    mod._compile(ts.transpileModule(source, { compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true,
    }, fileName: file }).outputText, file);
    return mod.exports;
  };
}

async function readCompany() {
  const origin = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL);
  if (origin.protocol !== "https:" || !/^[a-z0-9]+\.supabase\.co$/.test(origin.host) || origin.username || origin.password) throw Error("Sprawdź adres Supabase.");
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw Error("Brak konfiguracji lokalnego odczytu.");
  async function get(table, params) {
    const url = new URL("/rest/v1/" + table, origin);
    url.search = new URLSearchParams(params).toString();
    const res = await fetch(url, { method: "GET", redirect: "error", headers: {
      apikey: key, ...(key.startsWith("ey") ? { Authorization: "Bearer " + key } : {}),
    }, signal: AbortSignal.timeout(25000) });
    if (!res.ok) throw Error("Odczyt Supabase nie powiódł się: HTTP " + res.status);
    const rows = await res.json();
    if (rows.length !== 1) throw Error("Nie znaleziono jednego jednoznacznego rozliczenia PapiTrans.");
    return rows[0];
  }
  const profile = await get("profiles", { select: "workspace_id", name: "eq.PapiKing", role: "eq.admin", limit: "2" });
  const row = await get("workspaces", { select: "updated_at,miesiace:data->miesiace,ustawienia:data->ustawienia,ownerTransfers:data->ownerTransfers", id: "eq." + profile.workspace_id });
  return { revision: row.updated_at, data: row };
}

function compare(data, scenario = data) {
  if (!data.miesiace || !Object.keys(data.miesiace).length) throw Error("Brak danych miesięcznych do porównania.");
  const old = historicalReader();
  const now = name => require(path.join(root, name + ".ts"));
  const summarize = (reader, workspace) => reader("src/lib/tax").podatkiRoku(workspace).map(tax => {
    const due = reader("src/lib/company-settlement").companyTaxLiabilities(tax);
    const transfer = reader("src/lib/owner-transfers").transferBalance(due, workspace.ownerTransfers?.[tax.miesiac]);
    return { month: tax.miesiac, due, ...transfer, components: [Math.max(0, tax.vatDoZaplaty), tax.pitMiesiac, tax.zdrowotna, tax.obciazeniaPracownika, tax.rafal.charges] };
  });
  const before = summarize(old, data);
  // Simulation only: evaluate a correction even if a closed period has a frozen tax row.
  const draft = structuredClone(scenario);
  for (const m of Object.values(draft.miesiace)) if (m?.zamkniety) m.zamkniety = { ...m.zamkniety, locked: false };
  return summarize(now, draft).map((after, i) => {
    const m = data.miesiace[after.month];
    const imports = (m?.faktury ?? []).flatMap(f => f.pdfImport ? [f.pdfImport] : []);
    return { month: after.month, locked: !!m?.zamkniety?.locked, before: before[i].due, after: after.due,
      change: (Math.round(after.due * 100) - Math.round(before[i].due * 100)) / 100,
      paid: after.paid, remainingBefore: before[i].remaining, remainingAfter: after.remaining, excessAfter: after.excess,
      componentsBefore: before[i].components, componentsAfter: after.components,
      imports: imports.length, withoutVerifiedDocumentTotal: imports.filter(p => p.documentCheck?.matched !== true).length };
  });
}

// A missing original, ambiguous identity or a legacy vehicle override is not
// evidence for rewriting an invoice. Report these separately from arithmetic.
async function inspectOriginals(data, directory) {
  const { createHash } = require("node:crypto");
  const { extractInvoicePages } = require("../src/lib/invoice-pdf.ts");
  const { parseInvoiceTable } = require("../src/lib/invoice-table.ts");
  const { recalculateInvoiceImport, invoiceImportError, saveInvoicePreview } = require("../src/lib/invoice-import.ts");
  const files = fs.readdirSync(directory, { withFileTypes: true }).filter(f => f.isFile())
    .map(f => ({ name: f.name, number: /^ZLECENIA_TRANSPORTU_(\d+)(?:\s*\(\d+\))?\.pdf$/i.exec(f.name)?.[1] })).filter(f => f.number);
  const scenario = structuredClone(data);
  const months = {};
  for (const [month, m] of Object.entries(scenario.miesiace)) {
    const report = months[month] = { missing: 0, matched: 0, different: [], review: [] };
    for (const f of m.faktury ?? []) {
      const p = f.pdfImport;
      if (!p) continue;
      const number = p.numerFaktury || /ZLECENIA_TRANSPORTU_(\d+)/i.exec(p.nazwaPliku ?? "")?.[1];
      const candidates = files.filter(file => file.number === number);
      if (!candidates.length) { report.missing++; continue; }
      const copies = new Map();
      for (const candidate of candidates) {
        const bytes = fs.readFileSync(path.join(directory, candidate.name));
        copies.set(createHash("sha256").update(bytes).digest("hex"), bytes);
      }
      const review = reason => report.review.push({ number, reason });
      if (copies.size !== 1) { review("Różne pliki o tym samym numerze"); continue; }
      const from = p.invoiceImportDateFrom ?? p.filters?.dateFrom ?? p.zakresOd;
      const to = p.invoiceImportDateTo ?? p.filters?.dateTo ?? p.zakresDo;
      if (!from || !to || !p.filters?.driverName || p.settlementVehicleMode === "plate" || p.filters.settlementVehicleMode === "plate" || p.vehicleAssignmentRules?.some(r => r.active)) {
        review("Brak jednoznacznych filtrów lub historyczna reguła auta"); continue;
      }
      const parsed = parseInvoiceTable(await extractInvoicePages(copies.values().next().value), p.filters, p.vatRate);
      if (parsed.invoiceNumber !== number || !parsed.documentCheck.matched) { review("Niezgodny numer lub suma dokumentu"); continue; }
      const preview = recalculateInvoiceImport(parsed, { dateFrom: from, dateTo: to, overrides: p.recordOverrides ?? [],
        manualDateRangeSelected: !!p.manualDateRangeSelected, comment: p.komentarz ?? "", additions: p.dodatkiReczne ?? [] });
      const error = invoiceImportError(scenario.miesiace, Number(month), number, preview, f.id);
      if (error) { review(error); continue; }
      if (preview.netto === p.netto && preview.brutto === p.brutto) { report.matched++; continue; }
      const key = r => String(r.orderNumber).replace(/\s/g, "").replace(/\/[DI]$/i, "");
      const summarize = r => ({ order: r.orderNumber, date: r.date, driver: r.driverName, net: r.cost });
      const oldRows = p.pozycjeUwzglednione ?? [];
      const added = preview.includedRows.filter(r => !oldRows.some(old => key(old) === key(r))).map(r => {
        const rejected = p.pozycjeOdrzucone?.find(old => key(old) === key(r));
        return { ...summarize(r), priorReason: rejected?.reason, priorDriver: rejected?.driverName };
      });
      const removed = oldRows.filter(r => !preview.includedRows.some(next => key(next) === key(r))).map(summarize);
      report.different.push({ number, savedNet: p.netto, pdfNet: preview.netto, savedGross: p.brutto, pdfGross: preview.brutto, added, removed });
      f.pdfImport = saveInvoicePreview(preview, p.nazwaPliku, number);
      f.kwota = preview.brutto;
    }
  }
  return { months, scenario };
}

async function main() {
  const args = process.argv.slice(2);
  const index = args.indexOf("--pdf-dir");
  const directory = index === -1 ? null : args.splice(index, 2)[1];
  const [mode, file] = args;
  const input = mode === "--live-read-only" && !file ? await readCompany()
    : mode === "--file" && file ? { revision: null, data: JSON.parse(fs.readFileSync(file, "utf8")) } : null;
  if (!input) throw Error("Wybierz --file PLIK lub --live-read-only. Brak zapisu danych.");
  const data = input.data.data ?? input.data;
  const originals = directory ? await inspectOriginals(data, directory) : null;
  const rows = compare(data);
  const simulated = originals && compare(data, originals.scenario);
  console.log(JSON.stringify({ baseline, revision: input.revision, rows: rows.map((row, i) => ({
    ...row, ...(originals && { originals: originals.months[row.month], afterConfirmedReimports: simulated[i].after }),
  })) }, null, 2));
}
if (require.main === module) main().catch(e => { console.error(e.message); process.exitCode = 1; });
module.exports = { compare };
