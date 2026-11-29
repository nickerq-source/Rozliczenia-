import { adminSearch, DRIVER_NAMES, type DriverId } from "@/lib/admin-navigation";
import type { MiesiącId } from "@/lib/types";
import { IconPlus } from "../ui/icons";

export function CostEntryPicker({ month, onOpen }: { month: MiesiącId; onOpen?: (driver: DriverId) => void }) {
  return <details className="my-3 rounded-lg border border-line bg-surface">
    <summary className="flex min-h-11 cursor-pointer items-center gap-2 px-4 font-bold text-amber-brand"><IconPlus size={16} />Dodaj koszt</summary>
    <div className="border-t border-line p-3">
      <p className="mb-2 text-sm text-dim">Którego kierowcy dotyczy wydatek?</p>
      <div className="grid gap-2 sm:grid-cols-2">{(["zenia", "rafal"] as const).map(driver =>
        <a key={driver} className="flex min-h-11 items-center rounded-md border border-line px-3 text-sm font-semibold"
          href={"/admin" + adminSearch({ month, driver, area: "kierowcy", view: "samochod", tab: "koszty" })}
          onClick={e => { if (onOpen && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey) { e.preventDefault(); onOpen(driver); } }}>
          {DRIVER_NAMES[driver]}
        </a>)}</div>
    </div>
  </details>;
}
