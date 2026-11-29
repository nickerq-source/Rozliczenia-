// Build-time release check, never bundled into the client.
const required = {
  drivers: ["app_driver_id", "profile_id"],
  notifications_log: ["recipient_profile_id"],
  push_subscriptions: ["ownership_verified"],
};
function checkCatalog(catalog) {
  if (!catalog.definitions?.workspaces?.properties?.id || !catalog.paths?.["/drivers"])
    throw new Error("Nie można potwierdzić katalogu aktualnej bazy PapiTrans.");
  const missing = [];
  for (const [table, columns] of Object.entries(required)) {
    for (const col of columns) if (!catalog.definitions?.[table]?.properties?.[col]) missing.push(table+"."+col);
  }
  for (const rpc of ["register_owned_push_subscription","commit_driver_decision"])
    if (!catalog.paths["/rpc/"+rpc]?.post) missing.push(rpc);
  if (missing.length) throw new Error("Brak elementów migracji 015/016: "+missing.join(", ")+".");
}
async function main() {
  if (process.env.VERCEL_ENV !== "production" && !process.argv.includes("--require")) return;
  const url = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (url.protocol !== "https:" || url.username || url.password || !key)
    throw new Error("Niepełna konfiguracja Supabase.");
  const res = await fetch(new URL("/rest/v1/",url.origin), { redirect:"error",signal:AbortSignal.timeout(15000),
    headers:{apikey:key,Authorization:"Bearer "+key,Accept:"application/openapi+json"} });
  if (!res.ok) throw new Error("Nie można odczytać schematu Supabase: HTTP "+res.status);
  checkCatalog(await res.json());
  console.log("Katalog zgodny. Nie zastępuje kontroli SQL uprawnień i powiązań kierowców.");
}
if (require.main===module) main().catch(e=>{console.error("PapiTrans: wstrzymano publikację. "+e.message);process.exitCode=1;});
module.exports={checkCatalog};
