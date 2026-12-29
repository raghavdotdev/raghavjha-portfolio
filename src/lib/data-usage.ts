"use client";
import { useSyncExternalStore } from "react";

/** Everything about data lives on this device: her plan is not his plan. */
export type DataPrefs = {
  lowData: boolean; budgetMB: number; warnAt: number[];
  video: number; voice: number; other: number; since: number; dismissed: number;
};
const KEY = "afterhours:data";
const DEFAULTS: DataPrefs = {
  lowData: true, budgetMB: 2000, warnAt: [50, 80, 95], video: 0, voice: 0, other: 0, since: 0, dismissed: 0,
};

let state = DEFAULTS;
let loaded = false;
const listeners = new Set<() => void>();
let saveTimer: ReturnType<typeof setTimeout> | undefined;

function guessLowData() {
  const c = (navigator as Navigator & { connection?: { saveData?: boolean; type?: string } }).connection;
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  return Boolean(c?.saveData || c?.type === "cellular" || /Kolkata|Calcutta/.test(tz) || matchMedia("(pointer: coarse)").matches);
}
function load() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  try {
    const raw = localStorage.getItem(KEY);
    state = raw ? { ...DEFAULTS, ...JSON.parse(raw) } : { ...DEFAULTS, lowData: guessLowData(), since: Date.now() };
  } catch { state = { ...DEFAULTS, lowData: guessLowData(), since: Date.now() }; }
}
function persist() {
  clearTimeout(saveTimer); saveTimer = undefined;
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* private mode */ }
}
function emit() { listeners.forEach((l) => l()); }

export function getData() { load(); return state; }
export function setData(patch: Partial<DataPrefs>) { load(); state = { ...state, ...patch }; persist(); emit(); }
export function resetUsage() { setData({ video: 0, voice: 0, other: 0, since: Date.now(), dismissed: 0 }); }

export function addUsage(kind: "video" | "voice" | "other", n: number) {
  if (!(n > 0)) return;
  load();
  state = { ...state, [kind]: state[kind] + n };
  emit();
  saveTimer ??= setTimeout(persist, 2000);
}
export const totalUsed = (d: DataPrefs) => d.video + d.voice + d.other;

/** Highest warning crossed that has not been dismissed yet, or null. */
export function activeWarning(d: DataPrefs) {
  const pct = (totalUsed(d) / (d.budgetMB * 1e6)) * 100;
  const hit = d.warnAt.filter((w) => pct >= w).pop();
  return hit && hit > d.dismissed ? hit : null;
}

function subscribe(l: () => void) {
  listeners.add(l);
  addEventListener("pagehide", persist);
  return () => { listeners.delete(l); removeEventListener("pagehide", persist); };
}
export const useData = () => useSyncExternalStore(subscribe, getData, () => DEFAULTS);

/** Counts posters, scripts and API calls. Cross-origin images may report 0 bytes; use the body size when known. */
export function meterPage() {
  if (typeof PerformanceObserver === "undefined") return () => {};
  const o = new PerformanceObserver((list) => {
    let n = 0;
    for (const e of list.getEntries() as PerformanceResourceTiming[]) {
      // Video is metered by the player itself.
      if (e.initiatorType === "video" || /\.(ts|m4s|m3u8|mp4|aac)(\?|$)/.test(e.name)) continue;
      n += e.transferSize;
    }
    addUsage("other", n);
  });
  o.observe({ type: "resource", buffered: true });
  return () => o.disconnect();
}
