import type { PushSubscription } from "web-push";

// Only browser push services; never pass a user-chosen web server to web-push.
export function isPushEndpoint(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 4096 || !/^https:\/\/[!-~]+$/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.href === value && !url.username && !url.password && !url.port && !url.hash &&
      url.pathname.length > 1 && (url.hostname === "fcm.googleapis.com" ||
        /(?:^|\.)push\.services\.mozilla\.com$/.test(url.hostname) ||
        /(?:^|\.)push\.apple\.com$/.test(url.hostname) ||
        /(?:^|\.)notify\.windows\.com$/.test(url.hostname));
  } catch {
    return false;
  }
}

function validKey(value: unknown, length: number): value is string {
  if (typeof value !== "string" || value.length > 90 || !/^[A-Za-z0-9_-]+=*$/.test(value)) return false;
  const bytes = Buffer.from(value, "base64url");
  return bytes.length === length && bytes.toString("base64url") === value.replace(/=+$/, "") &&
    (length !== 65 || bytes[0] === 4);
}

export function parseSubscription(input: unknown): PushSubscription | null {
  if (!input || typeof input !== "object" || !("endpoint" in input) || !isPushEndpoint(input.endpoint) ||
      !("keys" in input) || !input.keys || typeof input.keys !== "object") return null;
  const keys = input.keys;
  if (!("p256dh" in keys) || !validKey(keys.p256dh, 65) || !("auth" in keys) || !validKey(keys.auth, 16)) return null;
  return { endpoint: input.endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } };
}
