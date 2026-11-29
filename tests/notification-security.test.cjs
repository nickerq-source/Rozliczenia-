/* eslint-disable @typescript-eslint/no-require-imports -- exercise the real TS handlers with Node's test runner. */
require("./helpers/register-ts.cjs");
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const Module = require("node:module");
const originalResolve = Module._resolveFilename;
Module._resolveFilename = function(name, ...args) {
  return originalResolve.call(this, name.startsWith("@/") ? path.resolve(__dirname, "../src", name.slice(2)) : name, ...args);
};
const session = require("../src/lib/supabase-server.ts");
const admin = require("../src/lib/supabase-admin.ts");
const binding = require("../src/lib/driver-binding-server.ts");
const push = require("../src/lib/webpush.ts");
const scoped = require("../src/lib/scoped-push.ts");
const cron = require("../src/lib/cron.ts");
const client = require("../src/lib/push.ts");
const audit = require("../src/app/api/audit/route.ts");
const subscribe = require("../src/app/api/push/subscribe/route.ts");
const history = require("../src/app/api/notifications/[token]/route.ts");
const diagnostics = require("../src/app/api/push/diagnostics/route.ts");
const reminders = require("../src/app/api/cron/note-reminders/route.ts");
const { notificationDestination } = require("../public/notification-destination.js");
Module._resolveFilename = originalResolve;

const profile = { id: "A", role: "admin", workspace_id: "W", name: "Admin" };
const notice = { workspaceId: "W", userName: "Admin", action: "faktura_status", description: "Test", url: "/admin?miesiac=6&zakladka=zarobek" };
const subscription = id => ({ endpoint: "https://fcm.googleapis.com/fcm/send/" + id, keys: {
  p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString("base64url"),
  auth: Buffer.alloc(16, 7).toString("base64url"),
} });
const devices = [
  ["admin", "A", "W", "admin"], ["partner", "B", "W", "admin"], ["zenia", "Z", "W", "driver"],
  ["rafal", "R", "W", "driver"], ["logistyk", "L", "W", "logistyk"], ["other", "E", "X", "admin"],
  ["orphan", null, null, null], ["old", "A", "W", "admin", false], ["moved", "M", "X", "admin"],
].map(([id, user_id, w, role, verified = true]) => ({ id, user_id, workspace_id: id === "other" ? "X" : "W",
  "profiles.workspace_id": w, "profiles.role": role, ownership_verified: verified, subscription: subscription(id) }));
const post = (body, method = "POST") => new Request("https://app.invalid/", { method, body: JSON.stringify(body) });

// In-memory request builder: apply the actual filters issued by the handler.
function setup(t, extra = {}) {
  const rows = { push_subscriptions: devices.map(x => ({ ...x })), notifications_log: [], audit_log: [], ...extra };
  const sent = [];
  const sql = { from(table) {
    let predicates = [], mutation;
    const query = {
      select() { return query; }, order() { return query; }, limit() { return query; },
      eq(k,v) { predicates.push(row => (k === "subscription->>endpoint" ? row.subscription.endpoint : row[k]) === v); return query; },
      insert(row) { rows[table].push(row); return Promise.resolve({ error: null }); },
      delete() { mutation = "delete"; return query; },
      update(row) { mutation = row; return query; },
      maybeSingle() { return Promise.resolve(query).then(r => ({ ...r, data: r.data?.[0] ?? null })); },
      then(ok, fail) {
        if (rows.failure === table) return Promise.resolve({ error: { message: "test" }, data: null }).then(ok, fail);
        const data = rows[table].filter(row => predicates.every(fn => fn(row)));
        if (mutation === "delete") rows[table] = rows[table].filter(row => !data.includes(row));
        else if (mutation) for (const row of data) Object.assign(row, mutation);
        return Promise.resolve({ error: null, data, count: data.length }).then(ok, fail);
      },
    };
    return query;
  } };
  t.mock.method(admin, "getAdminSupabase", () => sql);
  t.mock.method(session, "getServerSupabase", async () => sql);
  t.mock.method(session, "getSessionProfile", async () => profile);
  t.mock.method(binding, "getBoundSessionProfile", async () => profile);
  t.mock.method(binding, "driverRecipient", async (_db, ws, key) => ws === "W" ? ({ zenia: "Z", rafal: "R" }[key] ?? null) : null);
  t.mock.method(push, "getWebPush", () => ({
    async sendNotification(sub, payload) { sent.push([sub.endpoint.split("/").pop(), JSON.parse(payload).url]); },
  }));
  return { rows, sent, sql };
}

test("finance targets current workspace admins only; null owners and quarantined subscriptions are excluded", async t => {
  const { sent, rows } = setup(t);
  await scoped.notifyScoped({ ...notice, recipientDriverKey: "rafal" });
  assert.deepEqual(sent.map(([id]) => id), ["admin", "partner"]);
  assert.equal(rows.notifications_log[0].recipient_profile_id, null);
  sent.length = 0;
  assert.equal(await cron.notifyWorkspace("W", "faktura_oplacona", "test"), 2);
  assert.deepEqual(sent.map(([id]) => id), ["admin", "partner"]);
});

test("driver notices match the exact account in both directions; never send an admin link to a driver", async t => {
  const { sent, rows } = setup(t);
  for (const [key, id] of [["zenia", "Z"], ["rafal", "R"]]) {
    sent.length = 0;
    await scoped.notifyScoped({ ...notice, action: "wyplata_zmieniona", recipientDriverKey: key, recipientProfileId: id });
    assert.deepEqual(sent, [["admin", notice.url], ["partner", notice.url], [key, "/driver"]]);
    assert.equal(rows.notifications_log.at(-1).recipient_profile_id, id);
  }
  for (const key of [undefined, "rafal"]) {
    sent.length = 0;
    await scoped.notifyScoped({ ...notice, action: "notatka_kierowca", recipientDriverKey: key, recipientProfileId: "Z" });
    assert.deepEqual(sent.map(([id]) => id), ["admin", "partner"]);
    assert.equal(rows.notifications_log.at(-1).recipient_profile_id, null);
  }
  rows.failure = "push_subscriptions";
  sent.length = 0;
  await scoped.notifyScoped({ ...notice, action: "wyplata_zmieniona", recipientDriverKey: "zenia" });
  assert.deepEqual(sent, []);
});

test("a driver note without a matching profile stamp cannot deliver by key alone", async t => {
  const { sent, rows } = setup(t);
  await scoped.notifyScoped({ ...notice, action: "notatka_kierowca", recipientDriverKey: "rafal" });
  assert.deepEqual(sent.map(([id]) => id), ["admin", "partner"]);
  assert.equal(rows.notifications_log[0].recipient_profile_id, null);
});

test("only the admin UI allowlist is accepted; reported activity cannot impersonate a committed change", async t => {
  const { rows } = setup(t);
  for (const role of ["driver", "logistyk", null]) {
    const mock = t.mock.method(session, "getSessionProfile", async () => role && { ...profile, role });
    assert.equal((await audit.POST(post({}))).status, role ? 403 : 401);
    mock.mock.restore();
  }
  const body = { action: "faktura_status", entity: "invoice", entityId: "invoice-test", description: "Test" };
  for (const change of [{ action: "przelew_wlasciciel_zapisany" }, { entity: "payroll" },
    { url: "/api/other" }, { recipientDriverKey: "rafal" }]) {
    assert.equal((await audit.POST(post({ ...body, ...change }))).status, 400);
  }
  assert.equal(rows.audit_log.length, 0);
  assert.equal((await audit.POST(post({ ...body, workspaceId: "X", userName: "system", oldValue: 10, newValue: 20 }))).status, 200);
  assert.deepEqual(rows.audit_log[0], { workspace_id: "W", user_id: "A", user_name: "Admin", action: "ui:faktura_status",
    entity: "invoice", entity_id: "invoice-test", description: "Zgłoszenie z panelu (nie potwierdza zapisu): Test" });
});

test("no or incorrect cron secret is never authorization, including forced runs", async t => {
  const previous = process.env.CRON_SECRET;
  t.after(() => { if (previous === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = previous; });
  delete process.env.CRON_SECRET;
  const req = new Request("https://app.invalid/test?force=1");
  assert.equal(cron.cronAuthorized(req), false);
  assert.equal((await reminders.GET(req)).status, 401);
  process.env.CRON_SECRET = "   ";
  assert.equal(cron.cronAuthorized(req), false);
  process.env.CRON_SECRET = "test-secret";
  assert.equal(cron.cronAuthorized(req), false);
  assert.equal(cron.cronAuthorized(new Request(req, { headers: { authorization: "Bearer test-secret" } })), true);
});

test("reminder cron does not mark or broadcast unbound, mismatched or already-sent notes", async t => {
  const previous = process.env.CRON_SECRET;
  t.after(() => { if (previous === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = previous; });
  process.env.CRON_SECRET = "test-secret";
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Warsaw" }).format(new Date());
  const note = { kanal: "kierowca", dataWydarzenia: today, tresc: "test", driverId: "zenia", driverProfileId: "Z" };
  const ws = { id: "W", updated_at: "old", data: { notatki: [note, { ...note, driverId: "rafal", driverProfileId: "R" },
    { ...note, driverProfileId: "R" }, { ...note, driverId: undefined }, { ...note, odKierowcy: true }] } };
  const { sent, rows } = setup(t, { workspaces: [ws] });
  const req = new Request("https://app.invalid/test?force=1", { headers: { authorization: "Bearer test-secret" } });
  assert.equal((await (await reminders.GET(req)).json()).reminders, 2);
  assert.deepEqual(sent, [["zenia", "/driver?tab=wiadomosci"], ["rafal", "/driver?tab=wiadomosci"]]);
  assert.deepEqual(rows.notifications_log.map(n => n.recipient_profile_id), ["Z", "R"]);
  assert.equal((await (await reminders.GET(req)).json()).reminders, 0);
  assert.equal(sent.length, 2);
});

test("subscription RPC is session scoped and conflict preserves ownership; DELETE only removes the caller's device", async t => {
  const { rows, sql } = setup(t);
  const calls = [];
  sql.rpc = async (name, args) => { calls.push([name, args]); return { data: false, error: null }; };
  const body = { subscription: subscription("rafal"), workspace_id: "X", user_id: "R" };
  assert.equal((await subscribe.POST(post(body))).status, 409);
  assert.deepEqual(calls[0], ["register_owned_push_subscription", { p_workspace_id: "W", p_user_id: "A",
    p_user_name: "Admin", p_subscription: body.subscription }]);
  sql.rpc = async () => ({ data: true, error: null });
  assert.equal((await subscribe.POST(post({ subscription: subscription("admin") }))).status, 200);
  assert.equal((await subscribe.POST(post({ subscription: { ...body.subscription, endpoint: "https://invalid.test/example" } }))).status, 400);
  assert.equal((await subscribe.DELETE(post({ endpoint: body.subscription.endpoint }, "DELETE"))).status, 200);
  assert.equal(rows.push_subscriptions.some(s => s.id === "rafal"), true);
  assert.equal((await subscribe.DELETE(post({ endpoint: subscription("admin").endpoint }, "DELETE"))).status, 200);
  assert.equal(rows.push_subscriptions.some(s => s.id === "admin"), false);
  assert.equal(rows.push_subscriptions.some(s => s.id === "old"), true);
});

test("history and diagnostics are admin-only; navigation applies the same policy to history, push and old displayed notices", async t => {
  const { rows } = setup(t);
  const good = "/admin?menu=kierowcy&kierowca=rafal&widok=tankowanie&miesiac=11";
  const bad = "https://other.invalid/example";
  for (const value of [bad, "/api/push/subscribe", "//other.invalid", "/admin?next=outside"]) assert.equal(notificationDestination(value), null);
  assert.equal(notificationDestination(good), good);
  const params = { params: Promise.resolve({ token: "W" }) };
  const req = new Request("https://app.invalid/");
  rows.notifications_log.push({ workspace_id: "W", url: bad }, { workspace_id: "W", url: good });
  assert.deepEqual((await (await history.GET(req, params)).json()).notifications.map(n => n.url), [null, good]);
  assert.equal((await history.GET(req, { params: Promise.resolve({ token: "X" }) })).status, 403);
  t.mock.method(session, "getSessionProfile", async () => ({ ...profile, role: "driver" }));
  assert.equal((await history.GET(req, params)).status, 403);
  assert.equal((await history.POST(post({ action: "clear" }), params)).status, 403);
  assert.equal((await diagnostics.GET()).status, 403);

  const handlers = {}, opened = [], shown = [];
  const ctx = { self: { location: { origin: "https://app.invalid" }, addEventListener: (type, fn) => handlers[type] = fn,
    registration: { showNotification: (_title, value) => shown.push(value.data.url) } },
    clients: { matchAll: async () => [], openWindow: url => opened.push(url) }, URL };
  ctx.importScripts = () => vm.runInContext(fs.readFileSync(path.resolve(__dirname, "../public/notification-destination.js"), "utf8"), ctx);
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.resolve(__dirname, "../public/sw.js"), "utf8"), ctx);
  let pending;
  const waitUntil = promise => pending = promise;
  for (const url of [bad, good]) {
    handlers.push({ data: { json: () => ({ url }) }, waitUntil }); await pending;
    handlers.notificationclick({ notification: { close() {}, data: { url } }, waitUntil }); await pending;
  }
  assert.deepEqual(shown, ["/", good]);
  assert.deepEqual(opened, ["https://app.invalid/", "https://app.invalid" + good]);
});

test("logout cancels the browser subscription and clears displayed notices even when deregistration is offline", async t => {
  let stopped = 0, closed = 0, attempted = 0;
  const original = Object.getOwnPropertyDescriptor(globalThis, "navigator");
  t.after(() => Object.defineProperty(globalThis, "navigator", original));
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { serviceWorker: { getRegistration: async () => ({
    pushManager: { getSubscription: async () => ({ endpoint: subscription("old").endpoint, unsubscribe: async () => ++stopped > 0 }) },
    getNotifications: async () => [{ close: () => closed++ }],
  }) } } });
  t.mock.method(globalThis, "fetch", async (_url, init) => { attempted++; assert.equal(init.method, "DELETE"); throw new Error("offline"); });
  await client.unsubscribePush();
  assert.equal(stopped, 1); assert.equal(closed, 1); assert.equal(attempted, 1);
});

test("a quarantined device is rotated once; a conflict never triggers server-side deletion", async t => {
  const calls = [], storage = new Map();
  const device = name => ({ toJSON: () => subscription(name), unsubscribe: async () => { calls.push("stop:" + name); return true; } });
  const reg = { pushManager: { getSubscription: async () => device("old"), subscribe: async () => device("new") } };
  const globals = { navigator: { serviceWorker: { register: async () => reg, ready: Promise.resolve(reg) } },
    window: { isSecureContext: true, PushManager: {}, Notification: {}, atob: globalThis.atob },
    Notification: { requestPermission: async () => "granted" }, localStorage: { setItem: (k,v) => storage.set(k,v) } };
  for (const [k, value] of Object.entries(globals)) {
    const old = Object.getOwnPropertyDescriptor(globalThis, k);
    t.after(() => old ? Object.defineProperty(globalThis, k, old) : delete globalThis[k]);
    Object.defineProperty(globalThis, k, { value, configurable: true });
  }
  const env = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  t.after(() => { if (env === undefined) delete process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY; else process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = env; });
  process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY = "AQ";
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    const id = JSON.parse(init.body).subscription.endpoint.split("/").pop();
    calls.push(init.method + ":" + id);
    return new Response(null, { status: id === "old" ? 409 : 200 });
  });
  assert.equal(await client.subscribePush(), true);
  assert.deepEqual(calls, ["POST:old", "stop:old", "POST:new"]);
  assert.equal(storage.get(client.PUSH_ENABLED_KEY), "2");
});
