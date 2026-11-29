/* eslint-disable @typescript-eslint/no-require-imports -- isolated component test, using the project's TS compiler. */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ts = require("typescript");
const policy = require("../public/notification-destination.js");

// Feed the actual realtime callback old-format rows without a server-side sanitizer.
function panel() {
  const states = [], effects = [], opened = [];
  let i, mounted = false, incoming;
  const react = {
    useState(initial) {
      const k = i++;
      if (!mounted) states[k] = initial;
      return [states[k], value => { states[k] = typeof value === "function" ? value(states[k]) : value; }];
    },
    useEffect(fn) { if (!mounted) effects.push(fn); },
    useCallback(fn) { return fn; },
  };
  const channel = { on(_type, _options, fn) { incoming = fn; return this; }, subscribe() { return this; } };
  const imports = { react, "react/jsx-runtime": require("react/jsx-runtime"), "@/lib/push": { pushSupported: () => false },
    "@/lib/supabase-browser": { getBrowserSupabase: () => ({ channel: () => channel }) }, "@/lib/utils": { cn: (...v) => v.filter(Boolean).join(" ") },
    "../ui/icons": new Proxy({}, { get: (_target, key) => key }), "../ui/Card": { Card: "section" },
    "../../../public/notification-destination": policy,
  };
  const code = ts.transpileModule(fs.readFileSync(require.resolve("../src/components/panels/PowiadomieniaPanel.tsx"), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2020 } }).outputText;
  const result = { exports: {} };
  vm.runInNewContext(code, { exports: result.exports, require: key => imports[key], fetch: async () => ({ ok: true,
    json: async () => ({ notifications: [] }) }), window: { location: { assign: url => opened.push(url) } } });
  function render() {
    i = 0;
    const tree = result.exports.PowiadomieniaPanel({ token: "W", userName: "Admin" });
    mounted = true;
    effects.splice(0).forEach(fn => fn());
    return tree;
  }
  return { render, opened, receive: url => incoming({ new: { id: "x", action: "test_push",
    description: "synthetic", created_at: new Date().toISOString(), url } }) };
}

function findElement(tree, predicate) {
  if (Array.isArray(tree)) return tree.map(item => findElement(item, predicate)).find(Boolean);
  if (!tree?.props) return null;
  return predicate(tree) ? tree : findElement(tree.props.children, predicate);
}

test("collapsed banner and expanded history re-check raw realtime URLs without a migration", async () => {
  for (const url of ["https://outside.invalid/test", "/admin?zakladka=koszty"]) {
    const p = panel();
    p.render();
    await new Promise(resolve => setImmediate(resolve));
    p.receive(url);
    const banner = findElement(p.render(), el => el.type === "button" && el.props.className?.startsWith("mt-2 w-full"));
    banner.props.onClick();
    if (url.startsWith("/")) {
      assert.deepEqual(p.opened, [url]);
    } else {
      assert.deepEqual(p.opened, []);
      const row = findElement(p.render(), el => el.props.className?.includes("w-full text-left flex items-start gap-2 rounded-lg bg-surface2 px-3 py-2 transition-colors"));
      assert.equal(row.type, "div");
      assert.equal(row.props.onClick, undefined);
      p.receive("/driver?tab=wiadomosci");
      const link = findElement(p.render(), el => el.type === "button" && el.props.className?.includes("w-full text-left flex items-start gap-2 rounded-lg bg-surface2 px-3 py-2 transition-colors"));
      link.props.onClick();
      assert.deepEqual(p.opened, ["/driver?tab=wiadomosci"]);
    }
  }
});
