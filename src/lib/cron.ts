import { timingSafeEqual } from "node:crypto";
import { notifyScoped } from "./scoped-push";

export function cronAuthorized(req: Pick<Request, "headers">): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret || !secret.trim() || secret !== secret.trim()) return false;
  const expected = Buffer.from(`Bearer ${secret}`);
  const actual = Buffer.from(req.headers.get("authorization") ?? "");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** Finance cron: no driver key is accepted here. */
export async function notifyWorkspace(workspaceId: string, action: string, description: string) {
  const result = await notifyScoped({ workspaceId, userName: "system", action, description, url: "/dashboard" });
  return result.sent;
}
