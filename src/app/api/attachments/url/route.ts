import { NextRequest, NextResponse } from "next/server";
import { getBoundSessionProfile } from "@/lib/driver-binding-server";
import { ownsFuelPhoto, workspacePhotoPath } from "@/lib/driver-access";
import { getAdminSupabase } from "@/lib/supabase-admin";
import { signedParagonUrl } from "@/lib/storage";

export const runtime = "nodejs";

/**
 * Krótkotrwały podpisany URL do podglądu załącznika. Ścieżka musi należeć do
 * workspace zalogowanego użytkownika (prefiks <workspace_id>/), więc nie da się
 * podejrzeć cudzych plików.
 */
export async function GET(req: NextRequest) {
  const profile = await getBoundSessionProfile();
  if (!profile) return NextResponse.json({ error: "Brak sesji" }, { status: 401 });
  if (profile.role !== "admin" && !profile.driverOwner) {
    return NextResponse.json({ error: "Brak dostępu" }, { status: 403 });
  }

  const path = req.nextUrl.searchParams.get("path") ?? "";
  if (!workspacePhotoPath(profile.workspace_id, path)) {
    return NextResponse.json({ error: "Nieprawidłowa ścieżka" }, { status: 400 });
  }

  if (profile.driverOwner) {
    const { data, error } = await getAdminSupabase().from("workspaces").select("data").eq("id", profile.workspace_id).single();
    if (error || !data?.data || !ownsFuelPhoto(data.data, profile.id, profile.driverOwner, path)) {
      return NextResponse.json({ error: "Brak dostępu do zdjęcia." }, { status: 403 });
    }
  }
  const url = await signedParagonUrl(path);
  if (!url) {
    return NextResponse.json({ error: "Nie udało się utworzyć linku" }, { status: 502 });
  }
  return NextResponse.json({ url }, { headers: { "Cache-Control": "private, no-store" } });
}
