/* eslint-disable @typescript-eslint/no-require-imports -- isolated build preflight */
const test=require("node:test"), assert=require("node:assert/strict");
const {checkCatalog}=require("../scripts/check-release-schema.cjs");
test("production schema check refuses partial upgrades and an inaccessible catalog",()=>{
  const full={definitions:{workspaces:{properties:{id:{}}},drivers:{properties:{app_driver_id:{},profile_id:{}}},
    notifications_log:{properties:{recipient_profile_id:{}}},push_subscriptions:{properties:{ownership_verified:{}}}},
    paths:{"/drivers":{},"/rpc/register_owned_push_subscription":{post:{}},"/rpc/commit_driver_decision":{post:{}}}};
  assert.doesNotThrow(()=>checkCatalog(full));
  assert.throws(()=>checkCatalog({}),/katalogu/);
  for(const [table,field] of [["drivers","app_driver_id"],["drivers","profile_id"],["notifications_log","recipient_profile_id"],
    ["push_subscriptions","ownership_verified"]]){
    const d=structuredClone(full);delete d.definitions[table].properties[field];
    assert.throws(()=>checkCatalog(d),/015\/016/);
  }
  for(const rpc of ["register_owned_push_subscription","commit_driver_decision"]){
    const d=structuredClone(full);delete d.paths["/rpc/"+rpc].post;
    assert.throws(()=>checkCatalog(d),/015\/016/);
  }
});
