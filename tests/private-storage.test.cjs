/* eslint-disable @typescript-eslint/no-require-imports -- Node regression tests. */
require("./helpers/register-ts.cjs");
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { purgePrivateStorage, purgeLegacyWorkspace } = require("../src/lib/private-storage.ts");

function storage(keys) {
  const map = new Map(keys.map(key => [key, "synthetic"]));
  return { get length() { return map.size; }, key: i => [...map.keys()][i],
    removeItem: key => map.delete(key), keys: () => [...map.keys()] };
}
test("logout removes all financial snapshots, private drafts and device identity but keeps unrelated preferences", () => {
  const s = storage(["flota2026_a", "flota2026_b", "papitrans:rafal-calendar:abc:11", "papitrans_user",
    "papitrans_push_enabled", "papitrans_last_login", "unrelated"]);
  purgePrivateStorage(s);
  purgePrivateStorage(s);
  assert.deepEqual(s.keys(), ["papitrans_last_login", "unrelated"]);
});
test("upgrade removes old workspace copies immediately, preserving the active user's preferences", () => {
  const s = storage(["flota2026_a", "flota2026_b", "papitrans_push_enabled", "unrelated"]);
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  try {
    Object.defineProperty(globalThis, "localStorage", { configurable: true, value: s });
    purgeLegacyWorkspace();
    assert.deepEqual(s.keys(), ["papitrans_push_enabled", "unrelated"]);
  } finally {
    if (previous) Object.defineProperty(globalThis, "localStorage", previous);
    else delete globalThis.localStorage;
  }
});
