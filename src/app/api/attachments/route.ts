import { NextRequest, NextResponse } from "next/server";
import { getBoundSessionProfile } from "@/lib/driver-binding-server";
import { workspacePhotoPath } from "@/lib/driver-access";
import { uploadParagon, removeParagon } from "@/lib/storage";

export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * Załączniki kosztów w Supabase Storage. Upload (admin i kierowca) oraz
 * usunięcie (admin). W JSONB trzymamy tylko ścieżkę — dzięki temu blob
 * `workspaces.data` zostaje mały, a zdjęcia nie obciążają odczytu/zapisu.
 */

// POST { image: dataUrl } → { path, mime }
export async function POST(req: NextRequest) {
  const profile = await getBoundSessionProfile();
  if (!profile) return NextResponse.json({ error: "Brak sesji" }, { status: 401 });
  if (profile.role !== "admin" && !profile.driverOwner) {
    return NextResponse.json({ error: "Brak dostępu" }, { status: 403 });
  }

  let body: { image?: string };
  try {
    body = await req.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
  } catch {
    return NextResponse.json({ error: "Nieprawidłowy JSON" }, { status: 400 });
  }

  if (typeof body.image !== "string" || !body.image.startsWith("data:image/")) {
    return NextResponse.json({ error: "Brak prawidłowego obrazu" }, { status: 400 });
  }

  const res = await uploadParagon(profile.workspace_id, body.image);
  if (!res) {
    return NextResponse.json({ error: "Nie udało się wgrać pliku" }, { status: 502 });
  }
  return NextResponse.json(res);
}

// DELETE { path } — tylko admin; ścieżka musi należeć do jego workspace
export async function DELETE(req: NextRequest) {
  const profile = await getBoundSessionProfile();
  if (!profile) return NextResponse.json({ error: "Brak sesji" }, { status: 401 });
  if (profile.role !== "admin") {
    return NextResponse.json({ error: "Brak dostępu" }, { status: 403 });
  }

  let body: { path?: string };
  try {
    body = await req.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error();
  } catch {
    return NextResponse.json({ error: "Nieprawidłowy JSON" }, { status: 400 });
  }

  const path = body.path;
  if (typeof path !== "string" || !workspacePhotoPath(profile.workspace_id, path)) {
    return NextResponse.json({ error: "Nieprawidłowa ścieżka" }, { status: 400 });
  }

  if (!(await removeParagon(path))) return NextResponse.json({ error: "Nie udało się usunąć pliku." }, { status: 502 });
  return NextResponse.json({ ok: true });
}
