/* eslint-disable @typescript-eslint/no-require-imports -- offline Node route tests */
require("./helpers/register-ts.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const Module = require("node:module");
const pdfjs = require("pdfjs-dist/legacy/build/pdf.js");

const ws = "workspace-a";
const z = "00000000-0000-4000-8000-000000000001", r = "00000000-0000-4000-8000-000000000002";
const notice = "00000000-0000-4000-8000-000000000003";
const photo = ws + "/00000000-0000-4000-8000-000000000004.jpg";
const person = id => ({ id, workspace_id: ws, name: "Same display name", role: "driver" });
const link = (key, profile_id) => ({ workspace_id: ws, app_driver_id: key, profile_id, active: true });
const note = (key, id) => ({ id: key + "-note", driverId: key, driverProfileId: id, kanal: "kierowca", tresc: key, dataUtworzenia: "2026-08-01" });

function fixture() {
  const month = { dni: { "2026-08-03": { kolka: 1, szkolenie: 0, data: "2026-08-03" } },
    inneKoszty: [], faktury: [], obciazenia: [{ id: "z-d", nazwa: "Z deduction", kwota: 2 }],
    rafal: { days: [{ date: "2026-08-04", courses: 3, status: "praca", ordersNet: null, leaveNet: null, note: "admin annotation" }] },
    tankowanie: [{ id: "z-f", data: "2026-08-03", koszt: 100, createdBy: z, driverId: "zenia", vehicleId: "zv",
      dodaneBy: "Same display name", zalaczniki: [{ storagePath: photo }] },
      { id: "r-f", data: "2026-08-04", koszt: 120, createdBy: r, driverId: "rafal", vehicleId: "rv" }] };
  return { drivers: [link("rafal", r), link("zenia", z)], profiles: [person(z), person(r)],
    workspaces: [{ id: ws, updated_at: "2026-08-05T00:00:00Z", data: { miesiace: { 8: month },
      vehicles: [["zenia","zv"],["rafal","rv"]].map(([driverId,id]) => ({ id, driverId, name: id, tankCapacityLiters: 90 })),
      notatki: [note("zenia", z), note("rafal", r), { kanal: "kierowca", id: "legacy" }] } }],
    notifications_log: [z, r, null].map((id, i) => ({ id: i === 1 ? notice : "other-" + i, workspace_id: ws,
      recipient_profile_id: id, action: "notatka_kierowca", description: "notice-" + i, read: false })),
    audit_log: [] };
}

function memoryDb(tables) {
  return { from(table) {
    assert.ok(table in tables, table);
    const filters = []; let patch;
    const rows = () => tables[table].filter(row => filters.every(f => f(row))).map(row => {
      if (patch) Object.assign(row, patch);
      return structuredClone(row);
    });
    const q = { select() { return q; }, order() { return q; }, limit() { return q; },
      eq(k, v) { filters.push(row => row[k] === v); return q; },
      in(k, vs) { filters.push(row => vs.includes(row[k])); return q; },
      update(v) { patch = v; return q; },
      insert(v) { tables[table].push(structuredClone(v)); return { error: null }; },
      single() { const list = rows(); return { data: list[0], error: list.length === 1 ? null : { code: "PGRST116" } }; },
      maybeSingle() { const list = rows(); return { data: list.length === 1 ? list[0] : null, error: list.length > 1 ? {} : null }; },
      then(resolve) { resolve({ data: rows(), error: null }); } };
    return q;
  } };
}

// Load real route handlers, substituting only session, DB, storage and delivery.
let tables, db, session, notices, signed;
const original = Module._load;
const originalFetch = global.fetch;
global.fetch = () => { throw Error("Network disabled for synthetic driver tests"); };
Module._load = function(id, parent, main) {
  if (id === "./supabase-server" || id === "@/lib/supabase-server") return { getSessionProfile: async () => session, getServerSupabase: async () => db };
  if (id === "./supabase-admin" || id === "@/lib/supabase-admin") return { getAdminSupabase: () => db };
  if (id === "@/lib/scoped-push") return { notifyScoped: async n => notices.push(n) };
  if (id === "@/lib/storage") return { signedParagonUrl: async p => { signed.push(p); return "signed:fixture"; } };
  if (id.startsWith("@/")) id = path.resolve(__dirname, "../src", id.slice(2));
  return original.call(this, id, parent, main);
};
const route = name => require("../src/app/api/" + name + "/route.ts");
const payroll = route("driver/payroll"), verify = route("driver/verify"), notes = route("driver/notes");
const fuel = route("driver/fuel"), notifications = route("driver/notifications"), attachments = route("attachments/url");
const pdf = route("payroll-pdf/[month]"), recipients = route("admin/driver-recipients");
const language = route("driver/language");
const binding = require("../src/lib/driver-binding-server.ts");
const workspace = route("workspace/[token]");
Module._load = original;
test.after(() => { global.fetch = originalFetch; });
test.beforeEach(() => { tables = fixture(); db = memoryDb(tables); session = person(r); notices = []; signed = []; });
const body = obj => ({ json: async () => obj });
const url = query => ({ nextUrl: new URL("https://fixture.invalid/" + query) });
const month = { params: Promise.resolve({ month: "8" }) };

function putWorkspace(data, revision) {
  return workspace.PUT(new Request("https://fixture.invalid/", { method: "PUT",
    headers: { "if-match": revision }, body: JSON.stringify(data) }), { params: Promise.resolve({ token: ws }) });
}

test("ordinary PUT preserves bindings and the separate journals under the existing revision check", async () => {
  session = { ...person("admin"), role: "admin" };
  const record = tables.workspaces[0];
  record.data.ownerTransfers = { 8: [{ id: "journal-entry", cents: 1400 }] };
  record.data.fleetHistory = [{ id: "fleet-entry" }];
  const proposed = structuredClone(record.data);
  proposed.ownerTransfers = {}; proposed.fleetHistory = []; delete proposed.miesiace[8].rafal;
  delete proposed.miesiace[8].tankowanie[0].createdBy;
  const newNote = { id: "valid-new", kanal: "kierowca", driverId: "rafal", driverProfileId: r, tresc: "Message",
    miesiac: 8, dataUtworzenia: "2026-08-05T12:00:00Z" };
  proposed.notatki = [newNote];
  const previous = record.updated_at;
  assert.equal((await putWorkspace(proposed, "old-revision")).status, 409);
  const response = await putWorkspace(proposed, previous);
  assert.equal(response.status, 200); assert.notEqual(record.updated_at, previous);
  assert.equal(record.data.notatki[0].driverProfileId, r);
  assert.equal(record.data.miesiace[8].tankowanie[0].createdBy, z);
  assert.equal(record.data.miesiace[8].rafal.days[0].courses, 3);
  assert.deepEqual(record.data.ownerTransfers, { 8: [{ id: "journal-entry", cents: 1400 }] });
  assert.deepEqual(record.data.fleetHistory, [{ id: "fleet-entry" }]);
  assert.equal((await putWorkspace(proposed, previous)).status, 409);
});

test("ordinary PUT rejects a new note after binding changes, without a partial write", async () => {
  const record = tables.workspaces[0];
  const original = structuredClone(record);
  const proposed = structuredClone(record.data);
  proposed.notatki.push({ id: "next", kanal: "kierowca", driverId: "rafal", driverProfileId: r,
    tresc: "Message", miesiac: 8, dataUtworzenia: "2026-08-05T12:00:00Z" });
  assert.equal((await putWorkspace(proposed, record.updated_at)).status, 403);
  session = { ...person("admin"), role: "admin" };
  tables.drivers.find(row => row.profile_id === r).active = false;
  assert.equal((await putWorkspace(proposed, record.updated_at)).status, 400);
  assert.deepEqual(record, original);
});

test("binding is unique, active and workspace-specific; unbound and legacy logistics cannot receive driver records", async () => {
  assert.equal(await binding.boundDriverKey(db, ws, z), "zenia");
  assert.equal(await binding.boundDriverKey(db, ws, r), "rafal");
  tables.drivers.push(link("zenia", r));
  assert.equal(await binding.boundDriverKey(db, ws, r), null);
  assert.equal(await binding.driverRecipient(db, ws, "zenia"), null);
  tables.drivers = [link("zenia", z), { ...link("rafal", r), active: false }];
  assert.equal(await binding.driverRecipient(db, ws, "rafal"), null);
  assert.equal(await binding.boundDriverKey(db, "another-workspace", z), null);
  for (const p of [person(r), { ...person(r), role: "logistyk" }]) {
    session = p;
    for (const response of [await payroll.GET(), await notes.GET(), await notifications.GET(), await fuel.GET(),
      await verify.POST(body({})), await pdf.GET(url(""), month), await attachments.GET(url("?path=" + photo)), await language.GET()])
      assert.equal(response.status, 403);
  }
  tables.profiles[0].name = "Logistyk";
  assert.equal(await binding.driverRecipient(db, ws, "zenia"), null);
});

test("payroll, PDFs and verification follow the bound calendar; no company or other driver details", async () => {
  for (const [key, id, date] of [["rafal", r, "2026-08-04"], ["zenia", z, "2026-08-03"]]) {
    session = person(id);
    const data = await (await payroll.GET()).json();
    assert.equal(data.driver, key);
    const m = data.miesiace.find(m => m.miesiac === 8);
    assert.deepEqual(m.dni.map(d => d.data), [date]);
    assert.doesNotMatch(JSON.stringify(data), /admin annotation|employeeIncomeTax|taxCost|faktury|inneKoszty/);
    if (key === "rafal") { assert.equal(m.doWyplaty, 270); assert.doesNotMatch(JSON.stringify(m), /Z deduction/); }
    else assert.equal(m.obciazenia[0].nazwa, "Z deduction");
    const v = await verify.POST(body({ miesiac: 8, dzien: date, akcja: "akceptuj", dayVersion: m.dni[0].dayVersion }));
    assert.equal(v.status, 200);
    const doc = await pdf.GET(url(""), month);
    assert.equal(doc.status, 200); assert.match(doc.headers.get("content-disposition"), key === "rafal" ? /rafal/ : /yevhenii/);
    const parsed = await pdfjs.getDocument({ data: new Uint8Array(await doc.arrayBuffer()), isEvalSupported: false }).promise;
    try {
      const page = await parsed.getPage(1);
      const content = (await page.getTextContent()).items.map(item => item.str).join(" ");
      if (key === "rafal") { assert.match(content, /2026-08-04/); assert.doesNotMatch(content, /Z deduction|admin annotation|Yevhenii/); }
      else { assert.match(content, /Z deduction/); assert.doesNotMatch(content, /Rafał|admin annotation/); }
    } finally { await parsed.destroy(); }
  }
  const m = tables.workspaces[0].data.miesiace[8];
  assert.deepEqual(m.zgloszenia.map(x => x.profileId), [z]); assert.deepEqual(m.rafal.zgloszenia.map(x => x.profileId), [r]);
  m.zamkniety = { locked: true };
  assert.equal((await verify.POST(body({ miesiac: 8, dzien: m.zgloszenia[0].dzien, akcja: "akceptuj", dayVersion: m.zgloszenia[0].dayVersion }))).status, 409);
  session = { ...person("admin"), role: "admin" };
  assert.equal((await pdf.GET(url(""), month)).status, 403);
  assert.equal((await pdf.GET(url("?driver=rafal"), month)).status, 200);
});

test("driver thread, receipt confirmation and notifications only touch the specified recipient", async () => {
  for (const [key,id] of [["zenia",z],["rafal",r]]) {
    session = person(id);
    const j = await (await notes.GET()).json();
    assert.equal(j.unreadCount, 1); assert.deepEqual(j.notatki.map(n => n.tresc), [key]);
    assert.equal((await notes.PATCH(body({ action: "read", id: key + "-note" }))).status, 200);
    assert.equal((await notes.POST(body({ tresc: "reply " + key }))).status, 200);
    const created = tables.workspaces[0].data.notatki[0];
    assert.equal(created.driverId, key); assert.equal(created.driverProfileId, id);
    assert.equal(notices.at(-1).recipientProfileId, undefined);
    assert.deepEqual((await (await notifications.GET()).json()).notifications.map(n => n.description),
      [key === "rafal" ? "notice-1" : "notice-0"]);
  }
  assert.equal((await notifications.PATCH(body({ id: notice, action: "read" }))).status, 200);
  assert.deepEqual(tables.notifications_log.map(n => n.read), [false, true, false]);
  assert.equal((await notes.PATCH(body({ action: "read", id: "legacy" }))).status, 404);
});

test("fuel uses immutable submitter, bound vehicles and pending status; attachment requires a unique own reference", async () => {
  session = person(z);
  assert.equal((await attachments.GET(url("?path=" + photo))).status, 200);
  for (const [key,id,vehicle] of [["zenia",z,"zv"],["rafal",r,"rv"]]) {
    session = person(id);
    const list = await (await fuel.GET()).json();
    assert.deepEqual(list.vehicles.map(v => v.id), [vehicle]);
    assert.deepEqual(list.tankowania.map(t => t.id), [key === "zenia" ? "z-f" : "r-f"]);
    const create = await fuel.POST(body({ data: "2026-08-07", koszt: 85, vehicleId: vehicle }));
    assert.equal(create.status, 200);
    const stored = tables.workspaces[0].data.miesiace[8].tankowanie.at(-1);
    assert.deepEqual([stored.createdBy,stored.driverId,stored.status],[id,key,"pending"]);
    assert.equal((await fuel.PATCH(body({ id: stored.id, note: "synthetic change" }))).status, 200);
    assert.equal((await fuel.DELETE(body({ id: stored.id, miesiac: 8 }))).status, 200);
  }
  tables.workspaces[0].data.miesiace[8].inneKoszty = [{ zalaczniki: [{ storagePath: photo }] }];
  session = person(z); assert.equal((await attachments.GET(url("?path=" + photo))).status, 403);
  assert.deepEqual(signed,[photo]);
});

test("recipient picker lists only provisioned drivers and never uses the legacy logistics account", async () => {
  session = { ...person("admin"), role: "admin" };
  tables.drivers = [link("zenia",z)]; tables.profiles[1].name = "Logistyk";
  assert.deepEqual((await (await recipients.GET()).json()).recipients.map(p => [p.driverId,p.profileId]), [["zenia",z]]);
});

test("missing optional language column uses own Auth metadata without disrupting payroll binding", async () => {
  const base = db;
  db = { ...base, from(table) {
    const query = base.from(table);
    const select = query.select;
    query.select = function(columns) {
      if (table === "profiles" && columns === "preferred_language") {
        query.single = () => ({ data: null, error: { code: "42703", message: "preferred_language does not exist" } });
      }
      return select.call(query, columns);
    };
    return query;
  }, auth: { admin: { async getUserById(id) {
    assert.equal(id, r);
    return { data: { user: { user_metadata: { preferred_language: "ru" } } } };
  } } } };
  assert.deepEqual(await (await language.GET()).json(), { language: "ru" });
  assert.equal((await payroll.GET()).status, 200);
});
