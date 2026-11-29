/* eslint-disable @typescript-eslint/no-require-imports -- Standalone in-memory PostgreSQL checks. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { PGlite } = require(process.env.PGLITE_MODULE || "@electric-sql/pglite");

const root = path.resolve(__dirname, "../..");
const sql = file => fs.readFileSync(path.join(root, file), "utf8");
const migration = sql("supabase/migrations/015_release_access.sql");
const catalog = sql("supabase/checks/015_catalog.sql");
const gate = sql("supabase/checks/015_postconditions.sql");
const value = async (db, q, params = []) => Object.values((await db.query(q, params)).rows[0])[0];
const as = (db, role, id, fn) => db.transaction(async tx => {
  assert.ok(["authenticated", "service_role"].includes(role));
  await tx.exec("SET LOCAL ROLE " + role);
  await tx.query("SELECT set_config('request.jwt.claim.sub',$1,true)", [id ?? ""]);
  return fn(tx);
});
const addProfile = async (db, ws, name, role, email = randomUUID() + "@example.invalid") => {
  const id = randomUUID();
  await db.query("INSERT INTO auth.users VALUES ($1,$2,$3)", [id, email, { preferred_language: "ru" }]);
  await db.query("INSERT INTO public.profiles(id,email,name,role,workspace_id) VALUES ($1,$2,$3,$4,$5)",
    [id,email,name,role,ws]);
  return id;
};
const addDriver = (db, ws, id, name) => value(db,
  "INSERT INTO public.drivers(workspace_id,profile_id,name) VALUES ($1,$2,$3) RETURNING id",[ws,id,name]);

async function prepare(db, snapshot) {
  await db.exec(`
    CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE service_role BYPASSRLS;
    CREATE PUBLICATION supabase_realtime;
    CREATE SCHEMA auth; CREATE TABLE auth.users(id uuid PRIMARY KEY,email text,raw_user_meta_data jsonb);
    CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS
      $$ SELECT nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
    GRANT USAGE ON SCHEMA auth TO anon,authenticated,service_role;
    CREATE SCHEMA storage;
    CREATE TABLE storage.buckets(id text PRIMARY KEY,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    CREATE TABLE storage.objects(id uuid PRIMARY KEY,bucket_id text);
    ALTER TABLE storage.buckets ENABLE ROW LEVEL SECURITY;
    ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;
    GRANT USAGE ON SCHEMA storage TO authenticated;
    GRANT SELECT ON storage.objects,storage.buckets TO authenticated;
    CREATE POLICY shared_media_read ON storage.objects FOR SELECT TO authenticated USING (true);
    CREATE POLICY shared_bucket_read ON storage.buckets FOR SELECT TO authenticated USING (true);
  `);
  for (const file of fs.readdirSync(path.join(root, "supabase/migrations")).sort()) {
    const n = Number(file.slice(0,3));
    if (n === 3 || n > (snapshot === "current" ? 13 : snapshot === "legacy-trigger" ? 11 : 8)) continue;
    await db.exec(sql("supabase/migrations/" + file));
  }
  if (snapshot !== "current") await db.exec("ALTER TABLE public.profiles DROP COLUMN preferred_language");
  if (snapshot === "legacy-base") await db.exec("DROP INDEX public.push_subscriptions_endpoint");
  const ws = await value(db, "SELECT id FROM public.workspaces");
  const other = await value(db, "INSERT INTO public.workspaces(name) VALUES ('Test other') RETURNING id");
  const owner = await addProfile(db, ws, "Owner", "admin"), partner = await addProfile(db, ws, "Partner", "admin");
  const z = await addProfile(db,ws,"Yevhenii","driver","kier01@papitrans.local");
  const l = await addProfile(db,ws,"Logistyk","driver");
  const dz = await addDriver(db,ws,z,"Yevhenii");
  const foreign = await addProfile(db,other,"Yevhenii","driver");
  await addDriver(db,other,foreign,"Yevhenii");
  await db.exec("UPDATE storage.buckets SET public=true WHERE id='paragony'");
  await db.exec("INSERT INTO storage.buckets(id,name,public) VALUES ('other-media','other-media',true)");
  await db.exec("INSERT INTO storage.objects SELECT gen_random_uuid(),id FROM storage.buckets");
  await db.query("INSERT INTO public.invoices(workspace_id,month,week_number,date_from,date_to) VALUES ($1,7,1,'2026-07-01','2026-07-07')",[ws]);
  await db.query("INSERT INTO public.other_costs(workspace_id,month,name,amount) VALUES ($1,7,'Test',12.34)",[ws]);
  await db.query("INSERT INTO public.notes(workspace_id,author_name,content) VALUES ($1,'Owner','Test')",[ws]);
  await db.query("INSERT INTO public.month_locks(workspace_id,month) VALUES ($1,7)",[ws]);
  await db.query("INSERT INTO public.settings(workspace_id) VALUES ($1)",[ws]);
  await db.query("INSERT INTO public.audit_log(workspace_id,user_name,action,entity,description) VALUES ($1,'Owner','test','test','Test')",[ws]);
  if (snapshot !== "current") await db.query(
    "INSERT INTO public.fuel_entries(workspace_id,month,amount) VALUES ($1,7,12.34)",[ws]);
  await db.query("INSERT INTO public.notifications_log(workspace_id,user_name,action,description) VALUES ($1,'Test','test','Legacy')",[ws]);
  await db.query(`INSERT INTO public.push_subscriptions(workspace_id,user_id,user_name,subscription)
    VALUES ($1,$2,'Owner','{"endpoint":"https://push.example.invalid/legacy"}')`,[ws,owner]);
  return { ws,other,owner,partner,z,l,dz,foreign };
}

for (const snapshot of ["current","legacy-trigger","legacy-base"]) test("upgrade and role contracts: " + snapshot, async () => {
  const db = new PGlite(); // no URL, socket, environment credentials or disk database
  try {
    const { ws,other,owner,partner,z,l,dz,foreign } = await prepare(db,snapshot);
    await db.exec(catalog);
    await db.exec(migration);
    await db.exec(gate);
    await db.exec(catalog);
    assert.equal(await value(db,"SELECT count(*)::int FROM public.push_subscriptions WHERE NOT ownership_verified"),1);
    assert.equal(await value(db,"SELECT count(*)::int FROM public.notifications_log WHERE recipient_profile_id IS NULL"),1);
    assert.equal(await value(db,"SELECT preferred_language FROM public.profiles WHERE id=$1",[z]),snapshot === "current" ? "pl" : "ru");
    if (snapshot !== "current") {
      assert.equal(await value(db,"SELECT amount FROM public.fuel_entries"),"12.34");
      assert.equal(await value(db,"SELECT count(*)::int FROM pg_trigger WHERE tgname='trg_guard_driver_fuel_pending_update'"),
        snapshot === "legacy-trigger" ? 1 : 0);
    }
    // Explicit future provisioning is a separate owner operation, not an upgrade side effect.
    const r = await addProfile(db,ws,"Second driver","driver"), dr = await addDriver(db,ws,r,"Second driver");
    await db.query("UPDATE public.drivers SET app_driver_id='rafal' WHERE id=$1",[dr]);
    for (const id of [dz,dr]) {
      await db.query("INSERT INTO public.payrolls(workspace_id,driver_id,month) VALUES ($1,$2,7)",[ws,id]);
      await db.query("INSERT INTO public.driver_days(workspace_id,driver_id,date) VALUES ($1,$2,'2026-07-01')",[ws,id]);
    }
    for (const [actor,driverId] of [[z,dz],[r,dr],[l,null],[foreign,null]]) {
      await as(db,"authenticated",actor,async tx => {
        assert.equal(await value(tx,"SELECT public.get_driver_id()"),driverId);
        assert.equal(await value(tx,"SELECT public.get_user_role()"),actor === l ? "logistyk" : "driver");
        assert.equal(await value(tx,"SELECT count(*)::int FROM public.profiles"),1);
        assert.deepEqual((await tx.query("SELECT bucket_id FROM storage.objects")).rows,[{bucket_id:"other-media"}]);
        assert.deepEqual((await tx.query("SELECT id FROM storage.buckets")).rows,[{id:"other-media"}]);
        for (const t of ["drivers","payrolls","driver_days"]) {
          const rows = (await tx.query("SELECT " + (t === "drivers" ? "id" : "driver_id") + " AS id FROM public." + t)).rows;
          assert.deepEqual(rows,driverId ? [{id:driverId}] : []);
        }
        for (const t of ["workspaces","audit_log","notifications_log","notes","invoices","other_costs","settings","month_locks"])
          assert.equal(await value(tx,"SELECT count(*)::int FROM public." + t),0);
      });
    }
    for (const admin of [owner,partner]) await as(db,"authenticated",admin,async tx => {
      assert.deepEqual((await tx.query("SELECT id FROM public.workspaces")).rows,[{id:ws}]);
      assert.equal(await value(tx,"SELECT count(*)::int FROM public.payrolls"),2);
      for (const t of ["invoices","other_costs","notes","settings","month_locks","notifications_log"])
        assert.equal(await value(tx,"SELECT count(*)::int FROM public." + t),1);
      await tx.query("UPDATE public.workspaces SET data=$2, updated_at=clock_timestamp() WHERE id=$1",[ws,{ test:admin }]);
      await tx.query("UPDATE public.notifications_log SET read=true WHERE workspace_id=$1",[ws]);
    });
    const audits = (await db.query("SELECT user_id,old_value,new_value FROM public.audit_log WHERE action='workspace_saved'")).rows;
    assert.deepEqual(audits.map(a=>a.user_id).sort(),[owner,partner].sort());
    for (const log of audits) {
      assert.deepEqual(Object.keys(log.old_value),["revision"]);
      assert.deepEqual(Object.keys(log.new_value),["revision"]);
    }
    await assert.rejects(as(db,"authenticated",owner,async tx => {
      await tx.query("UPDATE public.workspaces SET data='{}' WHERE id=$1",[ws]);
      throw new Error("cancel synthetic transaction");
    }),/cancel synthetic transaction/);
    assert.deepEqual(await value(db,"SELECT data FROM public.workspaces WHERE id=$1",[ws]),{test:partner});
    assert.equal(await value(db,"SELECT count(*)::int FROM public.audit_log WHERE action='workspace_saved'"),2);
    await as(db,"service_role",null,async tx => {
      const sub = (id,w,name,tail,key) => value(tx,
        "SELECT public.register_owned_push_subscription($1,$2,$3,$4)",[w,id,name,{
          endpoint:"https://push.example.invalid/" + tail,keys:{p256dh:key,auth:"synthetic"}
        }]);
      assert.equal(await sub(owner,ws,"Owner","legacy","a"),false);
      assert.equal(await sub(z,ws,"Yevhenii","fresh","a"),true);
      assert.equal(await sub(z,ws,"Yevhenii","fresh","b"),true);
      assert.equal(await sub(r,ws,"Second driver","fresh","c"),false);
      assert.equal(await sub(foreign,other,"Yevhenii","new","d"),false);
      assert.equal(await sub(l,ws,"Logistyk","new","e"),false);
      const verified = (await tx.query("SELECT user_id,subscription#>>'{keys,p256dh}' AS key FROM public.push_subscriptions WHERE ownership_verified")).rows;
      assert.deepEqual(verified,[{user_id:z,key:"b"}]);
    });
    await assert.rejects(db.exec(sql("supabase-setup.sql")), /Wycofany instalator/);
    assert.equal(await value(db,"SELECT count(*)::int FROM public.workspaces"),2);
  } finally { await db.close(); }
});

test("ambiguous legacy rows abort the whole upgrade without removing records", async () => {
  const db = new PGlite();
  try {
    const { ws,z } = await prepare(db,"legacy-trigger");
    await addDriver(db,ws,z,"Yevhenii");
    await assert.rejects(db.exec(migration), e => e.code === "23505");
    await db.exec("ROLLBACK");
    assert.equal(await value(db,"SELECT count(*)::int FROM public.drivers WHERE profile_id=$1",[z]),2);
    assert.equal(await value(db,"SELECT amount FROM public.fuel_entries"),"12.34");
    assert.equal(await value(db,"SELECT count(*)::int FROM information_schema.columns WHERE table_schema='public' AND column_name='app_driver_id'"),0);
  } finally { await db.close(); }
});

test("a known login with a mismatched profile does not acquire the payroll key", async () => {
  const db = new PGlite();
  try {
    const { z } = await prepare(db,"legacy-base");
    await db.query("UPDATE public.profiles SET email='other@example.invalid' WHERE id=$1",[z]);
    await assert.rejects(db.exec(migration),/no exact verified binding/);
    await db.exec("ROLLBACK");
    assert.equal(await value(db,"SELECT amount FROM public.fuel_entries"),"12.34");
    assert.equal(await value(db,"SELECT count(*)::int FROM information_schema.columns WHERE table_schema='public' AND column_name='app_driver_id'"),0);
  } finally { await db.close(); }
});
