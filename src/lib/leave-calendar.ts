// Monthly full-time norm (8 h/day). A holiday on Saturday also reduces the norm.
export function nominalWorkdays(year: number, month: number): number {
  if (!Number.isInteger(year) || year < 2026 || !Number.isInteger(month) || month < 1 || month > 12) return 0;
  // Gregorian Easter (Meeus/Jones/Butcher); Easter Monday and Corpus Christi move with it.
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - c % 4) % 7;
  const n = h + l - 7 * Math.floor((a + 11 * h + 22 * l) / 451) + 114;
  const easter = Date.UTC(year, Math.floor(n / 31) - 1, n % 31 + 1);
  const holidays = new Set([101,106,501,503,815,1101,1111,1224,1225,1226]);
  for (const offset of [1, 60]) {
    const date = new Date(easter + offset * 86400000);
    holidays.add((date.getUTCMonth() + 1) * 100 + date.getUTCDate());
  }
  const length = new Date(Date.UTC(year, month, 0)).getUTCDate();
  let total = 0;
  for (let day = 1; day <= length; day++) {
    const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
    if (dow !== 0 && dow !== 6) total++;
    if (dow !== 0 && holidays.has(month * 100 + day)) total--;
  }
  return total;
}

export function leaveShareNet(net: number, days: number, nominal: number) {
  return Math.round(Math.round(net * 100) * days / nominal) / 100;
}
