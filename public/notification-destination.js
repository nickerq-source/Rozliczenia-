// Also loaded by the classic service worker; keep one policy for stored and live links.
function notificationDestination(value) {
  if (typeof value !== "string" || value.length > 1024 || /[^a-zA-Z0-9_?&=/.-]/.test(value)) return null;
  const [path, search, extra] = value.split("?");
  const keys = {
    "/": [], "/dashboard": [],
    "/admin": ["miesiac", "month", "zakladka", "menu", "kierowca", "widok", "pojazd", "zgloszenie"],
    "/driver": ["tab"],
  };
  if (!Object.hasOwn(keys, path) || extra !== undefined) return null;
  if (search === undefined) return path;
  const seen = new Set();
  for (const pair of search.split("&")) {
    const match = /^([a-z]+)=([a-zA-Z0-9_-]{1,128})$/.exec(pair);
    if (!match || !keys[path].includes(match[1]) || seen.has(match[1])) return null;
    seen.add(match[1]);
  }
  return value;
}

if (typeof module !== "undefined" && module.exports) module.exports = { notificationDestination };
else self.notificationDestination = notificationDestination;
