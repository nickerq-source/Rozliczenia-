/* eslint-disable @typescript-eslint/no-require-imports -- Offline Playwright test with the real workspace view. */
require("./helpers/register-ts.cjs");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const runtime = require("next/dist/compiled/webpack/webpack");
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || "playwright");
const { domyslneDaneMiesiaca } = require("../src/lib/business-logic.ts");

test("zamknięty miesiąc: CSV, Excel i widok wydruku bez odblokowania i bez zapisu", async t => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "papitrans-closed-export-"));
  t.after(() => fs.rmSync(out, { recursive: true, force: true }));
  runtime.init();
  const compiler = runtime.webpack({ mode: "development", devtool: false, entry: path.resolve("tests/admin-workspace-harness.tsx"),
    output: { path: out, filename: "bundle.js" },
    resolve: { extensions: [".tsx", ".ts", ".js"], alias: { "@": path.resolve("src"), "next/navigation$": path.resolve("tests/helpers/navigation-mock.ts") } },
    plugins: [new runtime.webpack.DefinePlugin({ "process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY": '""' })],
    module: { rules: [{ test: /\.tsx?$/, exclude: /node_modules/, use: path.resolve("tests/helpers/webpack-ts.cjs") }, { test: /\.css$/, type: "asset/source" }] } });
  await new Promise((resolve, reject) => compiler.run((err, stats) => compiler.close(() =>
    err || stats.hasErrors() ? reject(err || Error(stats.toString({ all: false, errors: true }))) : resolve())));
  const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE } : {}) });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, serviceWorkers: "block" });
  const writes = [];
  const month = { ...domyslneDaneMiesiaca(11), zamkniety: { locked: true },
    inneKoszty: [{ id: "cost", data: "2026-11-04", nazwa: "Serwis testowy ABC", koszt: 123 }] };
  await page.route("**/*", route => {
    const request = route.request(), url = new URL(request.url());
    if (request.method() !== "GET") { writes.push(url.pathname); return route.abort(); }
    if (url.origin !== "http://test.invalid") return route.abort();
    if (url.pathname === "/bundle.js") return route.fulfill({ path: path.join(out, "bundle.js"), contentType: "application/javascript" });
    if (url.pathname === "/admin") return route.fulfill({ contentType: "text/html; charset=utf-8", body: '<div id="root"></div><script src="/bundle.js"></script>' });
    if (url.pathname === "/api/workspace/synthetic-workspace") return route.fulfill({ json: { data: { miesiace: { 11: month } }, updated_at: "2026-11-18T12:00:00Z" } });
    return route.fulfill({ status: 404, body: "" });
  });
  await page.goto("http://test.invalid/admin?menu=firma&miesiac=11");
  await page.getByText(/Listopad 2026: miesiąc zamknięty\. Historyczne zamknięcie bez zapisanego wyliczenia podatków\./).waitFor();
  for (const name of ["CSV", "Excel"]) {
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name, exact: true }).click();
    assert.match(fs.readFileSync(await (await download).path(), "utf8"), /Serwis testowy ABC/);
  }
  const popup = page.waitForEvent("popup");
  await page.getByRole("button", { name: "PDF", exact: true }).click();
  const printPage = await popup;
  await printPage.getByText("Serwis testowy ABC", { exact: true }).waitFor();
  assert.deepEqual(writes, []);
});
