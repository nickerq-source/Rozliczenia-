// Panel kierowcy — tylko widok wypłaty (dane przez server API, RLS blokuje resztę)

import { redirect } from "next/navigation";
import { getBoundSessionProfile } from "@/lib/driver-binding-server";
import { DriverView, DriverLogout } from "@/components/DriverView";

export const dynamic = "force-dynamic";

export default async function DriverPage() {
  const profile = await getBoundSessionProfile();

  if (!profile) redirect("/login");
  if (profile.role !== "driver") redirect("/dashboard");

  if (!profile.driverOwner) return <main className="p-6">Brak przypisania konta do kierowcy. Skontaktuj się z administratorem. <DriverLogout /></main>;
  return <DriverView key={profile.id} name={profile.name} driver={profile.driverOwner} />;
}
