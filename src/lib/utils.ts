// Pomocnicze utility

export function cn(...classes: (string | undefined | false | null)[]): string {
  return classes.filter(Boolean).join(" ");
}

/** Bezpieczne parsowanie liczby — puste lub NaN zwraca 0 */
export function parseNum(val: string | number | undefined | null): number {
  if (val === "" || val === null || val === undefined) return 0;
  const n = typeof val === "number" ? val : parseFloat(String(val).replace(",", "."));
  return isNaN(n) ? 0 : n;
}
