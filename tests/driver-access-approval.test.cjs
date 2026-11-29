/* eslint-disable @typescript-eslint/no-require-imports -- isolated Node unit fixtures */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");
require("./helpers/register-ts.cjs");
const access = require("../src/lib/driver-access.ts");
const { boundDriverKey, driverRecipient } = require("../src/lib/driver-binding-server.ts");
const { currentDayReport, dayVersion, invalidateEditedDays } = require("../src/lib/day-confirmation.ts");
const { decide } = require("../src/lib/driver-approval.ts");
const { domyslneDaneMiesiaca } = require("../src/lib/business-logic.ts");
const { readAdminLocation } = require("../src/lib/admin-navigation.ts");

const p = { id: "own", role: "driver", workspace_id: "w", name: "Test" };
const path = "w/776f2160-e319-4a88-9770-46dce466f595.jpg";
const row = { id: "fuel", createdBy: "own", driverId: "zenia", status: "pending", koszt: 100, data: "2026-09-02", zalaczniki: [{ storagePath: path }] };
const data = () => ({ miesiace: { 9: { ...domyslneDaneMiesiaca(9), tankowanie: [structuredClone(row)] }, 10: domyslneDaneMiesiaca(10) } });
const fuel = { kind: "fuelDecision", month: 9, id: "fuel", decision: "approve", target: 10 };
const at = "2026-11-18T09:00:00Z";
function moduleWith(file, dependencies, importsOnly = false) {
  const code = ts.transpileModule(fs.readFileSync(file, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const loaded = { exports: {} };
  vm.runInNewContext(code, { module: loaded, exports: loaded.exports, require: name => {
    if (importsOnly && !(name in dependencies)) return {};
    assert.ok(name in dependencies, name);
    return dependencies[name];
  }, console });
  return loaded.exports;
}

test("unassigned driver is refused before data, storage or PDF access in self-service handlers", async () => {
  const bindings = {
    "next/server": { NextResponse: { json(body, opts) { return { body, status: opts?.status }; } } },
    "@/lib/supabase-server": { getSessionProfile: async () => p },
    "@/lib/driver-binding-server": { getBoundSessionProfile: async () => ({ ...p, driverOwner: null }),
      isDriverKey: require("../src/lib/driver-binding-server.ts").isDriverKey },
    "@/lib/dates": require("../src/lib/dates.ts"),
    "@/lib/driver-visibility": require("../src/lib/driver-visibility.ts"),
  };
  for (const [file, methods] of Object.entries({
    "driver/payroll": ["GET"], "payroll-pdf/[month]": ["GET"], "driver/fuel": ["GET", "POST", "PATCH", "DELETE"],
    "driver/notes": ["GET", "POST", "PATCH"], "driver/verify": ["POST"], "driver/notifications": ["GET"],
    "driver/language": ["GET", "PATCH"], "attachments/url": ["GET"], "attachments": ["POST"],
    "push/subscribe": ["POST"], "push/diagnostics": ["GET"], "audit": ["POST"],
  })) {
    const route = moduleWith(`src/app/api/${file}/route.ts`, bindings, true);
    for (const method of methods) {
      assert.equal((await route[method]({ nextUrl: new URL("https://example.invalid/") }, { params: Promise.resolve({ month: "9" }) })).status, 403, `${method} ${file}`);
    }
  }
});

test("both payroll keys require a unique active binding and a matching profile for delivery", async () => {
  let drivers = [{ profile_id:"own", app_driver_id:"zenia",workspace_id:"w",active:true },
    { profile_id:"second",app_driver_id:"rafal",workspace_id:"w",active:true }];
  const profiles = [{ ...p }, { ...p,id:"second" }];
  const db = { from(table) {
    let rows = table === "drivers" ? drivers : profiles;
    return { select() { return this; }, eq(k,v) { rows=rows.filter(r=>r[k]===v); return this; },
      maybeSingle() { return rows.length===1 ? {data:rows[0]} : {data:null,error:{}}; } };
  }};
  assert.equal(await boundDriverKey(db,"w","own"),"zenia");
  assert.equal(await driverRecipient(db,"w","rafal"),"second");
  assert.equal(await boundDriverKey(db,"other","own"),null);
  profiles[1].name="Logistyk"; assert.equal(await driverRecipient(db,"w","rafal"),null);
  drivers.push({...drivers[0],profile_id:"third"});
  assert.equal(await boundDriverKey(db,"w","own"),null);
  drivers=drivers.map(d=>({...d,active:false}));
  assert.equal(await boundDriverKey(db,"w","second"),null);
});

test("photo must be a unique attachment of the authenticated author's own fuel; labels cannot grant access", () => {
  const d = data();
  assert.ok(access.workspacePhotoPath("w", path));
  assert.equal(access.workspacePhotoPath("other", path), false);
  assert.ok(access.ownsFuelPhoto(d, "own", "zenia", path));
  assert.equal(access.ownsFuelPhoto(d, "other", "zenia", path), false);
  for (const changes of [{ createdBy: undefined, dodaneBy: p.name }, { createdBy: "other", dodaneBy: p.name }, { driverId: "rafal" }])
    assert.equal(access.ownsFuel({ ...row, ...changes }, p.id, "zenia"), false);
  d.miesiace[10].inneKoszty.push({ zalaczniki: [{ storagePath: path }] });
  assert.equal(access.ownsFuelPhoto(d, "own", "zenia", path), false);
});

test("only the explicitly addressed driver sees a driver note", () => {
  const note = { kanal:"kierowca", driverId:"zenia", driverProfileId:"own" };
  assert.ok(access.isOwnerNote(note,"own","zenia"));
  for (const patch of [{kanal:"admin"},{driverId:"rafal"},{driverProfileId:undefined},{driverProfileId:"second"}])
    assert.equal(access.isOwnerNote({...note,...patch},"own","zenia"),false);
});

test("fuel decision preserves other rows, moves exactly once and links the correct profile, vehicle and month", () => {
  const d = data();
  d.miesiace[9].tankowanie.push({ ...row, id: "other", driverId: "rafal" });
  d.miesiace[9].tankowanie[0].vehicleId = "v";
  const result = decide(d, fuel, at);
  assert.equal(d.miesiace[9].tankowanie.length, 2);
  assert.deepEqual(result.data.miesiace[9].tankowanie.map(t => t.id), ["other"]);
  assert.equal(result.data.miesiace[10].tankowanie[0].status, "approved");
  assert.equal(result.audit.before.status, "pending");
  const url = new URL(result.audit.url, "https://example.invalid");
  const nav = readAdminLocation(url.search);
  assert.deepEqual([nav.month, nav.driver, nav.view, url.searchParams.get("pojazd")], [10, "zenia", "tankowanie", "v"]);
  assert.throws(() => decide(result.data, { ...fuel, month: 10 }, at));
});

test("locks on either month block approval; archive and rejection exclude fuel from reports", () => {
  for (const m of [9, 10]) {
    const d = data(); d.miesiace[m].zamkniety = { locked: true };
    assert.throws(() => decide(d, fuel, at));
    assert.equal(d.miesiace[9].tankowanie[0].status, "pending");
  }
  for (const decision of ["archive", "reject"]) {
    const result = decide(data(), { ...fuel, target: 9, decision, reason: "Test" }, at);
    assert.equal(result.data.miesiace[9].tankowanie[0].includeInReports, false);
    assert.equal(result.audit.after.status, decision === "reject" ? "rejected" : "approved");
  }
});

test("changing any displayed day field or pay invalidates confirmation; stale correction cannot be accepted", () => {
  const d = data(), m = d.miesiace[9], date = "2026-09-02";
  const day = m.dni[date] = { data: date, kolka: 2, szkolenie: 0 };
  const report = { id: "r", dzien: date, kolkaSystem: 2, kolkaProponowane: 3, status: "zaakceptowany", dayVersion: dayVersion(day, 200) };
  m.zgloszenia = [report];
  assert.ok(currentDayReport(report, day, 200));
  for (const edit of [{ kolka: 1 }, { szkolenie: 100 }, { zlecenia: 1 }, { stawkaZlecenia: 90 }, { dayType: "urlop" }]) {
    const next = { ...day, ...edit };
    assert.equal(currentDayReport(report, next, 200), false);
    assert.deepEqual(invalidateEditedDays(m, { ...m, dni: { [date]: next } }).zgloszenia, []);
  }
  assert.equal(currentDayReport(report, day, 250), false);
  report.status = "zgloszony";
  const cmd = { kind: "dayDecision", month: 9, id: "r", accept: true };
  const result = decide(d, cmd, at);
  assert.equal(result.data.miesiace[9].dni[date].kolka, 3);
  assert.equal(result.audit.after.status, "przyjety");
  day.kolka = 4;
  assert.throws(() => decide(d, cmd, at));
  assert.equal(decide(d, { ...cmd, accept: false }, at).audit.after.status, "odrzucony");
});

test("admin decisions: unauthorised, stale, lost CAS and audit failure never send push or acknowledge success", async () => {
  let role = "driver", saved = { data: null }, commits = 0, pushes = 0;
  const q = { select() { return this; }, eq() { return this; }, single() { return { data: { data: data(), updated_at: "current" } }; } };
  const route = moduleWith("src/app/api/admin/driver-decision/route.ts", {
    "next/server": { NextResponse: { json(body, options) { return { body, status: options?.status ?? 200 }; } } },
    "@/lib/supabase-server": { getSessionProfile: () => ({ ...p, role }), getServerSupabase: () => ({ from: () => q }) },
    "@/lib/supabase-admin": { getAdminSupabase: () => ({ rpc(name, args) { assert.equal(name, "commit_driver_decision"); assert.equal(args.p_actor, p.id); commits++; return saved; } }) },
    "@/lib/driver-approval": require("../src/lib/driver-approval.ts"),
    "@/lib/closed-periods": require("../src/lib/closed-periods.ts"),
    "@/lib/scoped-push": { pushRecordedDecision: async () => { pushes++; } },
  });
  const post = revision => route.POST({ json: () => ({ command: fuel, revision }) });
  assert.equal((await post("current")).status, 403);
  role = "admin"; assert.equal((await post("stale")).status, 409); assert.equal(commits, 0);
  assert.equal((await post("current")).status, 409);
  saved = { error: {} }; assert.equal((await post("current")).status, 503);
  assert.equal(pushes, 0);
  saved = { data: "committed" }; assert.equal((await post("current")).body.updated_at, "committed"); assert.equal(pushes, 1);
});

test("a recorded decision notifies verified administrators only and does not duplicate the database notice", async () => {
  let error = true;
  const sent = [];
  const filters = [];
  const route = moduleWith("src/lib/scoped-push.ts", {
    "../../public/notification-destination": { notificationDestination: v => v },
    "./driver-visibility": { czyWidoczneDlaKierowcy: () => false },
    "./driver-binding-server": {}, "./push-subscription-policy": { parseSubscription: v => v },
    "./webpush": { getWebPush: () => ({ sendNotification: async (_,payload) => sent.push(JSON.parse(payload).url) }) },
    "./supabase-admin": { getAdminSupabase: () => ({ from(table) {
      assert.equal(table,"push_subscriptions");
      return { select() { return this; },eq(k,v) { filters.push([k,v]);return this; },
        then(done) { done({error,data:[{user_id:"admin",subscription:{endpoint:"example"}}]}); } };
    } }) },
  });
  await route.pushRecordedDecision("w","Test","/admin");
  assert.deepEqual(sent,[]);
  error=false; await route.pushRecordedDecision("w","Test","/admin");
  assert.deepEqual(sent,["/admin"]);
  for (const pair of [["workspace_id","w"],["profiles.workspace_id","w"],["ownership_verified",true],["profiles.role","admin"]])
    assert.ok(filters.some(([k,v])=>k===pair[0] && v===pair[1]));
});
