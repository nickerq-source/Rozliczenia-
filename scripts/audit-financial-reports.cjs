/* eslint-disable @typescript-eslint/no-require-imports -- Offline browser proof with synthetic data. */
const fs = require("node:fs");
const assert = require("node:assert/strict");
const os = require("node:os");
const path = require("node:path");
const runtime = require("next/dist/compiled/webpack/webpack");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
require("../tests/helpers/register-ts.cjs");
const { domyslneDaneMiesiaca } = require("../src/lib/business-logic.ts");
const { podatkiMiesiaca } = require("../src/lib/tax.ts");
const { applyOwnerTransfer } = require("../src/lib/owner-transfers.ts");

async function main() {
  const data = { ustawienia: { pracownikOficjalnyEnabled: true, pracownikBruttoMies: 1255 },
    miesiace: { 7: { ...domyslneDaneMiesiaca(7), leasing: 0, dni: { "2026-07-01": { data: "2026-07-01", kolka: 1, szkolenie: 0 } } },
      11: { ...domyslneDaneMiesiaca(11), leasing: 0 } } };
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "papitrans-math-"));
  let browser;
  try {
    runtime.init();
    const compiler = runtime.webpack({ mode: "development", devtool: false,
      entry: path.resolve("tests/admin-workspace-harness.tsx"), output: { path: out, filename: "bundle.js" },
      resolve: { extensions: [".tsx", ".ts", ".js"], alias: { "@": path.resolve("src"), "next/navigation$": path.resolve("tests/helpers/navigation-mock.ts") } },
      plugins: [new runtime.webpack.DefinePlugin({ "process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY": '""' })],
      module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: path.resolve("tests/helpers/webpack-ts.cjs") }, { test: /\.css$/, type: "asset/source" }] },
    });
    await new Promise((resolve, reject) => compiler.run((error, stats) => compiler.close(() =>
      error || stats.hasErrors() ? reject(error || Error(stats.toString({ all: false, errors: true }))) : resolve())));
    browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE } : {}) });
    const page = await browser.newPage({ serviceWorkers: "block" });
    let revision = "2026-11-18T12:00:00Z";
    await page.route("**/*", route => {
      const url = new URL(route.request().url());
      if (url.origin === "http://audit.invalid" && url.pathname === "/api/admin/owner-transfers" && route.request().method() === "POST") {
        const body = route.request().postDataJSON();
        if (body.revision !== revision) return route.fulfill({ status: 409, json: { error: "Konflikt wersji." } });
        revision = new Date(Date.parse(revision) + 1000).toISOString();
        Object.assign(data, applyOwnerTransfer(data, body.command, "Admin test", revision, "audit-" + revision));
        return route.fulfill({ json: { data, updated_at: revision } });
      }
      if (url.origin !== "http://audit.invalid" || route.request().method() !== "GET") return route.abort();
      if (url.pathname === "/admin") return route.fulfill({ contentType: "text/html; charset=utf-8", body: '<div id="root"></div><script src="/bundle.js"></script>' });
      if (url.pathname === "/bundle.js") return route.fulfill({ contentType: "application/javascript", path: path.join(out, "bundle.js") });
      if (url.pathname === "/api/workspace/synthetic-workspace") return route.fulfill({ json: { data, updated_at: revision } });
      return route.fulfill({ status: 404, body: "" });
    });
    await page.goto("http://audit.invalid/admin?miesiac=11");
    await page.getByRole("button", { name: "Menu główne", exact: true }).click();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "CSV", exact: true }).click();
    const csv = fs.readFileSync(await (await download).path(), "utf8");
    const details = csv.split(/\r?\n\r?\n/)[0].split(/\r?\n/).slice(1);
    const exported = details.reduce((sum, line) => sum + Number(line.split(";").at(-1).replaceAll('"', "")), 0);
    const novTax = podatkiMiesiaca(data, 11);
    console.log("November Rafał only: CSV itemized tax cost =", exported, "tax engine =", novTax.kosztyPodatkowe);
    await page.getByRole("navigation", { name: "Działy firmy" }).getByRole("button", { name: "Raport", exact: true }).click();
    async function openStatementDetails() {
      for (const title of ["Szczegóły wypłat i wydatków miesiąca", "Wypłaty, zakupy i leasing: szczegóły", "Co składa się na leasing?", "Rozwinięcie podatków i składek za okres"]) {
        const summary = page.locator("details:not([open]) > summary").filter({hasText:title}).first();
        if (await summary.isVisible()) await summary.click();
      }
    }
    await openStatementDetails();
    const annualRow = page.getByText("Razem oficjalne (do podatku)", { exact: true }).locator("..");
    const annualText = await annualRow.innerText();
    const annualCost = Number(annualText.match(/[\d\s]+,\d{2}/)?.[0].replace(/\s/g, "").replace(",", "."));
    const julyTax = podatkiMiesiaca(data, 7);
    console.log("Żenia, only July worked: annual official cost =", annualCost, "tax engine =", julyTax.wynagrodzeniePodatkowe);
    assert.equal(exported, 5790.28);
    assert.equal(exported, novTax.kosztyPodatkowe);
    assert.equal(annualCost, 1647.3);
    assert.equal(annualCost, julyTax.wynagrodzeniePodatkowe);

    // A one-month business period makes annual, monthly and export figures directly comparable.
    delete data.miesiace[7];
    const nov = data.miesiace[11];
    nov.faktury = [{ id: "s", label: "Sprzedaż", kwota: 24600, amountMode: "brutto" }];
    nov.dni = { "2026-11-02": { data: "2026-11-02", kolka: 2, szkolenie: 0 } };
    nov.rafal = { days: Array.from({ length: 10 }, (_, i) => ({ date: "2026-11-" + String(i + 1).padStart(2, "0"), status: "praca", courses: 5, ordersNet: null, leaveNet: null, note: "" })) };
    const cost = { data: "2026-11-05", amountMode: "netto", vatRate: "0.23" };
    nov.tankowanie = [{ ...cost, id: "fuel", koszt: 100, litry: 20, status: "approved", driverId: "rafal" }];
    nov.inneKoszty = [{ ...cost, id: "service", koszt: 1000, nazwa: "Serwis" },
      { ...cost, id: "private", koszt: 100, nazwa: "Bez odliczenia", hasInvoice: false },
      { ...cost, id: "lease", spendingPurpose: "investment", koszt: 200, nazwa: "Rata", kategoria: "leasing" }];
    await page.goto("http://audit.invalid/admin?miesiac=11");
    await page.getByRole("button", { name: "Menu główne", exact: true }).first().click();
    const readAmount = async (label) => {
      await openStatementDetails();
      const target = label === "Leasing" ? page.getByText(/^Leasing(?:\s*\(|$)/).filter({ visible: true }) : page.getByText(label, { exact: true });
      const container = target.first().locator("..");
      const raw = await container.innerText();
      const value = raw.match(/-?\d[\d \u00a0\u202f]*,\d{2}(?=\s*zł)/g)?.at(-1);
      assert.ok(value, label + ": " + raw);
      return Number(value.replace(/\s/g, "").replace(",", "."));
    };
    const readTotals = csv => new Map(csv.trim().split(/\r?\n\r?\n/)[1].split(/\r?\n/).slice(1).map(line => {
      const [key, value] = line.split(";").map(cell => cell.replaceAll('"', ""));
      return [key, Number(value)];
    }));
    const checks = [
      ["Przychód brutto", "Sprzedaż brutto ujęta w rozliczeniu miesiąca", "Przychód brutto łącznie (faktury)", 24600],
      ["Wypłaty kierowców razem", "Wypłaty kierowców razem", "Wypłaty kierowców razem", 4700],
      ["Bieżące zakupy i leasing", "− Bieżące zakupy i leasing", "− Bieżące zakupy i leasing", 1476],
      ["Razem podatki i zobowiązania", "− Podatki i składki łącznie", "− Podatki i składki łącznie", 9242.84],
      ["Paliwo brutto", "Paliwo", "Paliwo", 123],
      ["Inne koszty brutto", "Inne koszty", "Inne koszty", 1353],
      ["Leasing brutto", "Leasing", "Leasing razem (brutto)", 246],
      ["Wydatki razem (z inwestycjami)", "Wydatki razem (z inwestycjami)", "Wydatki razem (z inwestycjami)", 8998.73],
      ["Wynik gotówkowy przed podatkami", "Wynik przed podatkami (po inwestycjach)", "Wynik przed podatkami (po inwestycjach)", 15601.27],
      ["VAT do zapłaty", "Odłożyć na VAT", "VAT do zapłaty w okresie", 4301],
      ["Podatek dochodowy", "Odłożyć na podatek dochodowy", "Podatek dochodowy do zapłaty łącznie", 1351.49],
      ["Wynik transportu po podatkach, przed inwestycjami", "Wynik transportu po podatkach, przed inwestycjami", "Wynik transportu po podatkach, przed inwestycjami", 9181.16],
      ["Inwestycje brutto (po korektach)", "Inwestycje brutto (po korektach)", "Inwestycje brutto (po korektach)", 246],
      ["Wynik po inwestycjach", "Wynik po inwestycjach", "Wynik po inwestycjach", 8935.16],
    ];
    for (const [, label,, expected] of checks) assert.equal(await readAmount(label), expected, "Podsumowanie: " + label);
    const downloaded = page.waitForEvent("download");
    await page.getByRole("button", { name: "CSV", exact: true }).click();
    const bothCsv = fs.readFileSync(await (await downloaded).path(), "utf8");
    const items = bothCsv.split(/\r?\n\r?\n/)[0];
    const rows = readTotals(bothCsv);
    const itemCents = items.split(/\r?\n/).slice(1).reduce((sum, row) => sum + Math.round(100 * Number(row.split(";").at(-1).replaceAll('"', ""))), 0);
    assert.equal(itemCents, 873758);
    assert.equal(rows.get("Koszty uznane do podatku dochodowego"), 8737.58);

    async function checkExcelAndPrint(expectedRows) {
      const excelDownload = page.waitForEvent("download");
      await page.getByRole("button", { name: "Excel", exact: true }).click();
      const sheet = fs.readFileSync(await (await excelDownload).path(), "utf8");
      const excelRows = await page.evaluate(html => {
        const doc = new DOMParser().parseFromString(html, "text/html");
        return Array.from(doc.querySelectorAll("table:last-of-type tr")).slice(1)
          .map(tr => Array.from(tr.cells, cell => cell.textContent));
      }, sheet);
      assert.deepEqual(excelRows.map(([key, value]) => [key, Number(value)]), [...expectedRows]);
      const printWindow = page.waitForEvent("popup");
      await page.getByRole("button", { name: "PDF", exact: true }).click();
      const print = await printWindow;
      await print.locator(".grid .box").first().waitFor();
      const printTotals = await print.locator(".grid .box").evaluateAll(boxes => boxes.map(box => [
        box.firstChild.textContent.replace(/:\s*$/, ""), box.querySelector("b").textContent,
      ]));
      assert.deepEqual(printTotals.map(([key, value]) => [key, Number(value.replace(/\s|zł/g, "").replace(",", "."))]), [...expectedRows]);
      await print.close();
    }
    await checkExcelAndPrint(rows);
    await page.getByRole("navigation", { name: "Działy firmy" }).getByRole("button", { name: "Raport", exact: true }).click();
    for (const [label,, annualLabel, expected] of checks) {
      assert.equal(rows.get(label), expected, "CSV: " + label);
      assert.equal(await readAmount(annualLabel), expected, "Raport: " + annualLabel);
    }
    assert.equal(await readAmount("Koszty uznane do podatku dochodowego"), 8737.58);
    await page.getByRole("navigation", { name: "Działy firmy" }).getByRole("button", { name: "Podatki", exact: true }).click();
    const settledNov=podatkiMiesiaca(data,11);
    for (const [label, expected] of [["Faktury sprzedażowe brutto", 24600], ["Wypłaty kierowców", 4700],
      ["Bieżące faktury kosztowe brutto", 1353], ["Pozostałe wydatki bieżące (bez faktury)", 123],
      ["VAT do zapłaty po odliczeniach", 4301], ["Podatek dochodowy właściciela (szacunek)", 1351.49],
      ["Składka zdrowotna właściciela (rezerwa)", settledNov.zdrowotna],
      ["Podatek i składki kierowców", settledNov.obciazeniaPracownika + settledNov.rafal.charges],
      ["Razem podatki i składki", 9242.84],
      ["Wynik transportu po podatkach, przed inwestycjami", 9181.16], ["Inwestycje brutto (po korektach)", 246], ["Wynik po inwestycjach", 8935.16]]) {
      assert.equal(await readAmount(label), expected, "Podatki: " + label);
    }
    await page.getByText("Bieżące faktury kosztowe brutto",{exact:true}).click();
    const invoices=page.getByRole("list",{name:"Pozycje bieżących faktur kosztowych"});
    assert.equal(await invoices.getByRole("listitem").count(),2);
    for (const [label, gross] of [["Serwis",1230],["Paliwo",123]]) {
      const row=invoices.getByRole("listitem").filter({hasText:label});
      assert.ok(await row.isVisible());
      assert.equal((await row.innerText()).replace(/\s/g,"").endsWith(gross.toFixed(2).replace(".",",")+"zł"),true);
    }
    await page.getByText("Szczegóły VAT, wypłat i zakupów",{exact:true}).click();
    assert.equal(await readAmount("Faktury kosztowe brutto łącznie z inwestycyjnymi"),1599);
    console.log("Podsumowanie / Raport / CSV: zgodne wartości w", checks.length, "porównaniach. Wynik: 8935,16 zł; koszt podatkowy pozycji CSV: 8737,58 zł.");
    // Carry VAT from a loss-making July; compare the year with the sum of the actual exports.
    data.miesiace[7] = { ...domyslneDaneMiesiaca(7), leasing: 0, inneKoszty: [
      { ...cost, id: "july", data: "2026-07-01", koszt: 10000, nazwa: "Serwis" }
    ] };
    const annualCents = new Map();
    for (const m of [7, 11]) {
      await page.goto("http://audit.invalid/admin?miesiac=" + m);
      await page.getByRole("button", { name: "Menu główne", exact: true }).first().click();
      const event = page.waitForEvent("download");
      await page.getByRole("button", { name: "CSV", exact: true }).click();
      const totals = readTotals(fs.readFileSync(await (await event).path(), "utf8"));
      assert.equal(totals.get("VAT do zapłaty"), m === 7 ? 0 : 2001);
      for (const [key, label] of checks) {
        const cents = Math.round(totals.get(key) * 100);
        assert.equal(Math.round(await readAmount(label) * 100), cents, "Miesiąc " + m + ": " + label);
        annualCents.set(key, (annualCents.get(key) ?? 0) + cents);
      }
    }
    await page.getByRole("navigation", { name: "Działy firmy" }).getByRole("button", { name: "Raport", exact: true }).click();
    for (const [key,, annualLabel] of checks) {
      assert.equal(Math.round(await readAmount(annualLabel) * 100), annualCents.get(key), "Suma miesięcy: " + key);
    }
    console.log("Lipiec + listopad: raport zgodny z sumą eksportów dla sprawdzonych pozycji, 2300 zł VAT przeniesione.");

    data.miesiace = { 6: { ...domyslneDaneMiesiaca(6), leasing: 0, podatekDochodowyStawkaMiesieczna: 0,
      faktury: [{ id: "june-test", label: "Faktura 1", kwota: 10000, amountMode: "netto" }] } };
    await page.goto("http://audit.invalid/admin?miesiac=7");
    await page.getByRole("button", { name: "Menu główne", exact: true }).first().click();
    assert.equal(await readAmount("Odłożyć na podatek dochodowy"), 1200);
    assert.equal(await readAmount("Wynik po inwestycjach"), -1200);
    assert.equal(await readAmount("Wynik transportu po kosztach i podatkach narastająco · Czerwiec – Lipiec 2026"), 7900);
    const adjustmentDownload = page.waitForEvent("download");
    await page.getByRole("button", { name: "CSV", exact: true }).click();
    const adjustment = readTotals(fs.readFileSync(await (await adjustmentDownload).path(), "utf8"));
    assert.equal(adjustment.get("Podatek dochodowy"), 1200);
    assert.equal(adjustment.get("Wynik po inwestycjach"), -1200);
    const prefix = "Narastająco (Czerwiec – Lipiec 2026): ";
    assert.equal(adjustment.get(prefix + "wynik po kosztach i podatkach"), 7900);
    await checkExcelAndPrint(adjustment);
    const tabs = page.getByRole("navigation", { name: "Działy firmy" });
    await tabs.getByRole("button", { name: "Raport", exact: true }).click();
    assert.equal(await readAmount("Podatek dochodowy do zapłaty łącznie"), adjustment.get(prefix + "podatek dochodowy"));
    assert.equal(await readAmount("RAZEM PODATKI I SKŁADKI ZA OKRES"), adjustment.get(prefix + "podatki i składki"));
    assert.equal(await readAmount("Wynik po inwestycjach"), 7900);
    await tabs.getByRole("button", { name: "Podatki", exact: true }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    const amountIn = async id => Number((await page.getByTestId(id).innerText()).replace(/\s|zł/g, "").replace(",", "."));
    assert.equal(await amountIn("owner-remaining"), 1200);
    await page.getByRole("button", { name: "Odnotuj przelew" }).click();
    await page.getByLabel("Kwota przelewu (zł)").fill("350,27");
    await page.getByLabel("Data przelewu").fill("2026-07-30");
    await page.getByRole("button", { name: "Zapisz przelew" }).click();
    await page.getByRole("status").filter({ hasText: "Przelew zapisany." }).waitFor();
    assert.equal(await amountIn("owner-remaining"), 849.73);
    assert.equal(await amountIn("transport-final"), adjustment.get("Wynik po inwestycjach"));
    await page.clock.setFixedTime(new Date("2026-11-18T12:00:00Z"));
    const tick = page.getByRole("checkbox", { name: "Przelano z Alior Banku na Nest Bank" });
    await tick.click();
    await page.getByRole("status").filter({ hasText: "Odnotowano przelew Alior → Nest." }).waitFor();
    assert.equal(await amountIn("owner-remaining"), 0);
    await page.reload();
    assert.ok(await tick.isChecked());
    assert.equal(await amountIn("transport-final"), -1200);
    page.once("dialog", dialog => dialog.accept());
    await tick.click();
    await page.getByRole("status").filter({ hasText: "Cofnięto oznaczenie przelewu." }).waitFor();
    assert.equal(await amountIn("owner-remaining"), 849.73);
    await page.getByText("Historia przelewów (2)", { exact: true }).click();
    page.once("dialog", dialog => dialog.accept());
    await page.getByRole("button", { name: "Cofnij wpis" }).click();
    await page.getByRole("status").filter({ hasText: "Cofnięto wpis przelewu." }).waitFor();
    assert.equal(await amountIn("owner-remaining"), 1200);
    assert.equal(await amountIn("transport-final"), -1200);
    await page.getByRole("button", { name: "Poprzedni widok", exact: true }).click();
    assert.equal(await readAmount("Bez oznaczenia opłacenia"), 4400);
    assert.equal(await page.getByTestId("tax-liability-7").count(), 1);
    assert.equal(await page.getByTestId("tax-liability-12").count(), 0);
    await page.getByText("Prognoza do końca 2026 roku", { exact: true }).click();
    assert.equal(await readAmount("Wynik z prognozą na koniec roku"), -4545.64);
    console.log("Wyrównanie 1200 zł: lipiec -1200 zł, narastająco 7900 zł, do zapłaty 4400 zł. Grudzień tylko w prognozie.");
    data.miesiace[7] = { ...domyslneDaneMiesiaca(7), leasing: 0, zamkniety: { locked: true } };
    await page.goto("http://audit.invalid/admin?miesiac=7");
    await page.getByRole("button", { name: "Menu główne", exact: true }).first().click();
    const closedDownload = page.waitForEvent("download");
    await page.getByRole("button", { name: "CSV", exact: true }).click();
    const closed = readTotals(fs.readFileSync(await (await closedDownload).path(), "utf8"));
    assert.deepEqual([...closed], [...adjustment]);
    await checkExcelAndPrint(closed);
    console.log("Zamknięty lipiec: CSV, Excel i wydruk PDF dostępne bez odblokowania, wszystkie kwoty jak przed zamknięciem.");
  } finally {
    if (browser) await browser.close();
    // Only files created by this run, in its private temporary directory.
    const bundle = path.join(out, "bundle.js");
    if (fs.existsSync(bundle)) fs.unlinkSync(bundle);
    if (!fs.readdirSync(out).length) fs.rmdirSync(out);
  }
}
main().catch(error => { console.error(error); process.exitCode = 2; });
