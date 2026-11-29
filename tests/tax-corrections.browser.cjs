/* eslint-disable @typescript-eslint/no-require-imports -- Real admin UI with an in-memory workspace and no external requests. */
const test = require("node:test"), assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path"), os = require("node:os");
const runtime = require("next/dist/compiled/webpack/webpack");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
require("./helpers/register-ts.cjs");
const { domyslneDaneMiesiaca } = require("../src/lib/business-logic.ts");
const { podatkiMiesiaca } = require("../src/lib/tax.ts");

test("panel: signed purchase and sale survive save; CSV uses the real document default", async t => {
  runtime.init();
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "papitrans-tax-ui-"));
  t.after(() => fs.rmSync(out, { recursive: true, force: true }));
  const compiler = runtime.webpack({ mode: "development", devtool: false, entry: path.resolve("tests/admin-workspace-harness.tsx"),
    output: { path: out, filename: "bundle.js" },
    resolve: { extensions: [".tsx", ".ts", ".js"], alias: { "@": path.resolve("src"), "next/navigation$": path.resolve("tests/helpers/navigation-mock.ts") } },
    module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: path.resolve("tests/helpers/webpack-ts.cjs") }, { test: /\.css$/, type: "asset/source" }] },
    plugins: [new runtime.webpack.DefinePlugin({ "process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY": '""' })] });
  await new Promise((resolve, reject) => compiler.run((err, stats) => compiler.close(() =>
    err || stats.hasErrors() ? reject(err || Error(stats.toString({ all: false, errors: true }))) : resolve())));
  const browser = await chromium.launch({ headless: true, executablePath: process.env.PLAYWRIGHT_EXECUTABLE || undefined });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  page.setDefaultTimeout(8000);
  let state = { ustawienia: { defaultCostHasInvoice: false, incomeTaxScope: "company_division",
    firstTaxRate: 0.17, secondTaxRate: 0.29, firstTaxThreshold: 50000 }, miesiace: { 7: { ...domyslneDaneMiesiaca(7), leasing: 0,
    inneKoszty: [{ id: "credit", data: "2026-07-04", nazwa: "Korekta kontrolna", koszt: 123, hasInvoice: true, kategoria: "inne", paidBy: "Firma" },
      { id: "no-doc", data: "2026-07-05", nazwa: "Brak oznaczenia", koszt: 18, kategoria: "inne", paidBy: "Firma" }] } } };
  let seq = 0;
  const revision = () => new Date(Date.UTC(2026, 6, 6, 12, 0, seq)).toISOString();
  await page.route("**/*", route => {
    const req = route.request(), url = new URL(req.url());
    if (url.origin !== "http://test.invalid") return route.abort();
    if (url.pathname === "/bundle.js") return route.fulfill({ path: path.join(out, "bundle.js"), contentType: "application/javascript" });
    if (url.pathname === "/admin") return route.fulfill({ contentType: "text/html; charset=utf-8", body: '<div id="root"></div><script src="/bundle.js"></script>' });
    if (url.pathname === "/api/workspace/synthetic-workspace") {
      if (req.method() === "PUT") { state = req.postDataJSON(); seq++; }
      return route.fulfill({ json: { data: state, updated_at: revision() } });
    }
    return route.fulfill({ json: {} });
  });
  const open = (tab, legacy = false) => page.goto("http://test.invalid/admin?miesiac=7&menu=firma&zakladka=" + tab + (legacy ? "&uklad=klasyczny" : ""));
  const put = () => page.waitForResponse(r => r.request().method() === "PUT");
  const edit = async (field, value) => {
    const saved = page.waitForResponse(resp => resp.request().method() === "PUT" && resp.request().postData()?.includes(value));
    await field.fill(value);
    await field.press("Tab");
    await saved;
  };
  await open("ustawienia");
  await page.getByText(/17% do 50\s000 zł, a 29%/).waitFor();
  const restore = page.getByRole("button", { name: /Przywróć skalę działu/ });
  page.once("dialog", dialog => dialog.dismiss());
  await restore.click();
  await page.waitForTimeout(750); // Longer than the workspace save debounce.
  assert.equal(seq, 0, "opening legacy settings or cancelling must not write history");
  page.once("dialog", dialog => dialog.accept());
  await Promise.all([put(), restore.click()]);
  const scale = () => [state.ustawienia.incomeTaxScope, state.ustawienia.firstTaxRate, state.ustawienia.secondTaxRate, state.ustawienia.firstTaxThreshold];
  const standard = ["company_division", 0.12, 0.32, 120000];
  assert.deepEqual(scale(), standard);
  await Promise.all([put(), page.getByRole("button", { name: "Samodzielne rozliczenie", exact: true }).click()]);
  await Promise.all([put(), page.getByText("Próg podatkowy", { exact: true }).locator("..").getByRole("spinbutton").fill("62500")]);
  assert.equal(state.ustawienia.firstTaxThreshold, 62500);
  page.once("dialog", dialog => dialog.accept());
  await Promise.all([put(), page.getByRole("button", { name: "Część tej samej firmy", exact: true }).click()]);
  assert.deepEqual(scale(), standard);
  await open("koszty", true);
  await page.getByRole("button", { name: /Samochód i działalność/ }).click();
  const expense = page.locator('input[type=number][value="123"]');
  assert.equal(await expense.getAttribute("min"), null);
  await edit(expense, "-123");
  assert.equal(state.miesiace[7].inneKoszty.find(r => r.id === "credit").koszt, -123);
  await open("zarobek");
  const sale = page.locator('input[type=number][placeholder="0"]').first();
  assert.equal(await sale.getAttribute("min"), null);
  await edit(sale, "-200");
  assert.equal(state.miesiace[7].faktury[0].kwota, -200);
  assert.deepEqual([podatkiMiesiaca(state, 7).vatNaliczony, podatkiMiesiaca(state, 7).vatNalezny], [-23, -46]);
  await open("podsumowanie");
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: "CSV", exact: true }).click();
  const csv = fs.readFileSync(await (await pending).path(), "utf8");
  assert.match(csv, /"Brak oznaczenia";"[^"]+";"brak dokumentu";"nie"/);
});
