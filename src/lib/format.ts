export function bytes(n: number) {
  if (n < 1e6) return `${Math.round(n / 1e3)} KB`;
  if (n < 1e9) return `${n < 1e7 ? (n / 1e6).toFixed(1) : Math.round(n / 1e6)} MB`;
  return `${(n / 1e9).toFixed(2)} GB`;
}

export function clock(s: number) {
  if (!Number.isFinite(s) || s < 0) s = 0;
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = Math.floor(s % 60);
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}` : `${m}:${String(sec).padStart(2, "0")}`;
}

export function runtime(s: number | null | undefined) {
  if (!s) return "";
  const m = Math.max(1, Math.round(s / 60));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ""}`.trim();
}

export const timeIn = (tz: string, at: number | Date = Date.now()) =>
  new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz }).format(at);

export const dayIn = (tz: string, at: number | Date = Date.now()) =>
  new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: tz }).format(at);

/** "Asia/Kolkata" → "Kolkata" */
// Many browsers still report the pre-2001 name.
export const city = (tz: string) => (tz === "Asia/Calcutta" ? "Kolkata" : tz.split("/").pop() ?? tz).replace(/_/g, " ");

function offsetMs(tz: string, at: number) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric",
    hour: "numeric", minute: "numeric", second: "numeric",
  }).formatToParts(at).map((x) => [x.type, x.value]));
  return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(at / 1000) * 1000;
}

/** Reads "2027-03-14T21:30" as wall-clock time in `tz`. Runs twice so DST edges come out right. */
export function zonedToUtc(local: string, tz: string) {
  const naive = Date.parse(`${local}:00Z`);
  let t = naive - offsetMs(tz, naive);
  t = naive - offsetMs(tz, t);
  return new Date(t);
}

export function validTimeZone(tz: string) {
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; }
}
