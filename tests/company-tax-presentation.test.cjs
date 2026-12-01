/* eslint-disable @typescript-eslint/no-require-imports -- Render local TSX on synthetic data without a browser or database. */
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");
const load = require("jiti").createJiti(__filename, {
  jsx: { runtime: "automatic" }, interopDefault: false, fsCache: false, alias: { "@": path.resolve(__dirname, "../src") },
});
const { PodsumowanieTab } = load("../src/components/tabs/PodsumowanieTab");
const { PodatkiDoZaplatyTab } = load("../src/components/tabs/PodatkiDoZaplatyTab");
const { PodatkiCard } = load("../src/components/PodatkiCard");
const { previewFixture } = load("./fixtures/admin-preview");
const { podatkiRoku, getUstawienia } = load("../src/lib/tax");
const { companyPeriod, companyTaxLiabilities } = load("../src/lib/company-settlement");
const { formatZl, obliczWynikMiesiaca } = load("../src/lib/business-logic");

const data = { ...previewFixture, podatkiOplacone: { 11: { oplacono: true } }, ownerTransfers: {
  11: [{ id: "partial", cents: 12345, date: "2026-11-28", recorded: { at: "2026-11-28", by: "Test" } }],
} };
const period = companyPeriod(podatkiRoku(data), 11, data);
const tax = period.months.at(-1);
const accrued = companyTaxLiabilities(tax);
const noWrite = () => assert.fail("A presentation render must not write");
const render = (component, props) => renderToStaticMarkup(React.createElement(component, props))
  .replace(/<[^>]+>/g, " ").replace(/\s+/gu, " ").trim();
const money = value => formatZl(value).replace(/\s+/gu, " ");
const taxProps = { data, period, onToggle: noWrite, saveTransfer: noWrite, busy: false };

test("purchase correction retains its sign in the deductible cost breakdown", () => {
  const m = { dni: {}, faktury: [], tankowanie: [], leasing: 0, inneKoszty: [
    { id: "return", data: "2026-07-14", nazwa: "Zwrot części", koszt: -123, amountMode: "brutto", vatRate: "0.23", hasInvoice: true },
  ] };
  const workspace = { miesiace: { 7: m } };
  const p = podatkiRoku(workspace).find(row => row.miesiac === 7);
  assert.equal(p.kosztyPodatkowe, -100);
  const result = obliczWynikMiesiaca(7, m, getUstawienia(workspace, 7), workspace.miesiace);
  const text = render(PodatkiCard, { p, wynik: result, taxForm: "skala" });
  assert.ok(text.includes("Zakupy po korektach uznane do podatku " + money(-100)));
});

test("owner balance uses recorded monthly transfers, not the legacy paid marker", () => {
  const text = render(PodatkiDoZaplatyTab, taxProps);
  assert.ok(text.includes("Szacunek za miesiąc: Listopad 2026"));
  assert.ok(text.includes("Wpis nie zleca przelewu ani nie potwierdza zapłaty podatku."));
  assert.ok(text.includes("Pozostało do przelania właścicielowi " + money(accrued - 123.45)));
  assert.ok(text.includes("Już przekazano właścicielowi " + money(123.45)));
});

test("legacy view separates monthly transport result, period markers and future forecast", t => {
  // Select the secondary local view for this server render; no click or save is performed.
  const useState = React.useState;
  t.mock.method(React, "useState", () => useState(true), { times: 1 });
  const text = render(PodatkiDoZaplatyTab, taxProps);
  assert.match(text, /Dział transportu · Listopad 2026/);
  assert.ok(text.includes("Wynik transportu po kosztach i podatkach " + money(tax.cashflowPoPodatkach)));
  assert.ok(text.includes("Podatki i składki narastająco · " + period.label));
  assert.ok(text.includes("Naliczono za okres " + money(period.totals.liabilities)));
  assert.ok(text.includes("Oznaczone jako opłacone " + money(accrued)));
  assert.ok(text.includes("Bez oznaczenia opłacenia " + money(period.totals.liabilities - accrued)));
  assert.match(text, /Prognoza do końca 2026 roku/);
});

test("admin summary labels company month, cumulative result and individual payroll independently", () => {
  const props = { miesiac: 11, dane: data.miesiace[11], months: data.miesiace, token: "test",
    userName: "Test", isAdmin: true, podatki: tax, period, ustawienia: getUstawienia(data, 11) };
  const company = render(PodsumowanieTab, { ...props, scope: "company" });
  assert.ok(company.includes("Wynik po inwestycjach " + money(tax.cashflowPoPodatkach)));
  assert.ok(company.includes("Wynik transportu po kosztach i podatkach narastająco · " + period.label + " " + money(period.totals.finalCash)));
  assert.ok(company.includes("Podatki transportu · Listopad 2026"));
  assert.doesNotMatch(company, /Wypłata Żeni · Listopad/);
  const payroll = render(PodsumowanieTab, { ...props, scope: "payroll" });
  assert.match(payroll, /Wypłata Żeni · Listopad 2026/);
  assert.doesNotMatch(payroll, /Wynik transportu po kosztach i podatkach|Wynik po inwestycjach|przed inwestycjami/);
});

test("monthly explanations show both drivers' payouts, contract costs and charges, not the owner transfer", t => {
  const result = obliczWynikMiesiaca(11, data.miesiace[11], getUstawienia(data, 11), data.miesiace);
  assert.ok(result.wynagrodzenieDoWyplaty > 0 && tax.rafal.payout > 0 && tax.obciazeniaPracownika > 0 && tax.rafal.charges > 0);
  const useState = React.useState;
  t.mock.method(React, "useState", initial => useState(initial === false ? true : initial));
  const text = render(PodatkiCard, { p: tax, wynik: result, taxForm: "skala" });
  assert.ok(text.includes("Wypłaty: Żenia " + money(result.wynagrodzenieDoWyplaty) + ", Rafał " + money(tax.rafal.payout)));
  assert.ok(text.includes("Zobowiązania z umów: Żenia " + money(tax.obciazeniaPracownika) + ", Rafał " + money(tax.rafal.charges) + ". Razem naliczono: " + money(accrued)));
  assert.ok(text.includes("koszt umowy Żeni: " + money(tax.wynagrodzeniePodatkowe) + ", Rafała: " + money(tax.rafal.taxCost)));
  assert.ok(text.includes("Wynik transportu po kosztach i podatkach: " + money(tax.cashflowPoPodatkach)));
});
