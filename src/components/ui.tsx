"use client";
import { AnimatePresence, motion } from "framer-motion";
import { CloudMoon, Coffee, Film, Flower2, Heart, Loader2, Moon, PawPrint, Popcorn, Sparkles, Sun, X, type LucideIcon } from "lucide-react";
import { useEffect, useRef, useSyncExternalStore } from "react";
import type { Presence, Profile } from "@/lib/types";
import { btn, type Tone } from "./ui-classes";

type BtnProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { tone?: Tone; busy?: boolean };
export function Button({ tone = "primary", busy, className = "", children, ...p }: BtnProps) {
  return <button {...p} disabled={p.disabled || busy} className={btn(tone, className)}>{busy && <Loader2 size={17} className="animate-spin" />}{children}</button>;
}
export function IconButton({ label, children, className = "", ...p }: React.ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return <button aria-label={label} title={label} {...p} className={`relative grid size-11 shrink-0 place-items-center rounded-full text-cream/85 transition-colors hover:bg-blush/12 hover:text-cream ${className}`}>{children}</button>;
}

export const AVATARS: Record<string, { icon: LucideIcon; from: string; to: string; label: string }> = {
  moon: { icon: Moon, from: "#6d2140", to: "#2a0f22", label: "Moon" },
  sun: { icon: Sun, from: "#d98452", to: "#7c2a2f", label: "Sun" },
  flower: { icon: Flower2, from: "#e8899a", to: "#8a1c37", label: "Flower" },
  coffee: { icon: Coffee, from: "#a8684a", to: "#40201a", label: "Chai" },
  popcorn: { icon: Popcorn, from: "#c7404f", to: "#5b1024", label: "Popcorn" },
  film: { icon: Film, from: "#574a63", to: "#1f1826", label: "Film" },
  paw: { icon: PawPrint, from: "#b98a6d", to: "#5a3328", label: "Paw" },
  heart: { icon: Heart, from: "#e0607c", to: "#651230", label: "Heart" },
  sparkles: { icon: Sparkles, from: "#9a6cb0", to: "#3a1a45", label: "Sparkles" },
  cloud: { icon: CloudMoon, from: "#56708c", to: "#1b2436", label: "Night cloud" },
};
export function Avatar({ id, size = 36, lit, className = "" }: { id: string; size?: number; lit?: boolean; className?: string }) {
  const a = AVATARS[id] ?? AVATARS.moon;
  return (
    <span aria-hidden className={`grid shrink-0 place-items-center rounded-full transition-all duration-700 ${className}`} style={{
      width: size, height: size, background: `radial-gradient(circle at 32% 28%, ${a.from}, ${a.to})`,
      opacity: lit === false ? 0.45 : 1, filter: lit === false ? "saturate(0.3)" : undefined,
      boxShadow: lit ? `0 0 ${size * 0.6}px -${size * 0.1}px ${a.from}` : undefined,
    }}><a.icon size={size * 0.46} strokeWidth={1.8} color="#fff3ee" /></span>
  );
}

export function presenceText(p: Presence | null) {
  if (!p) return "Offline";
  return { lobby: "Online", loading: "Loading the film", ready: "Ready", watching: "Watching", buffering: "Buffering", tap: "Needs to tap play", file: "Choosing their file" }[p.status];
}
export const presenceTone = (p: Presence | null) =>
  !p ? "bg-smoke" : p.status === "buffering" || p.status === "loading" || p.status === "tap" || p.status === "file" ? "bg-amber-400 breathe" : "bg-emerald-400";

export function Person({ profile, presence, you }: { profile: Profile; presence: Presence | null; you?: boolean }) {
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <Avatar id={profile.avatar} size={32} lit={!!presence} />
      <span className="min-w-0 leading-tight">
        <span className="block truncate text-sm font-medium">{you ? "You" : profile.display_name}</span>
        <span className="flex items-center gap-1.5 text-xs text-ash"><i className={`size-1.5 rounded-full ${presenceTone(presence)}`} />{presenceText(presence)}</span>
      </span>
    </span>
  );
}

export function Dialog({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  useEffect(() => {
    if (!open) return;
    const before = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.stopPropagation(); close.current(); }
      if (e.key !== "Tab" || !ref.current) return;
      const f = [...ref.current.querySelectorAll<HTMLElement>("button,a[href],input,select,textarea,iframe")].filter((x) => !x.hasAttribute("disabled"));
      if (!f.length) return;
      if (e.shiftKey && (document.activeElement === f[0] || document.activeElement === ref.current)) { e.preventDefault(); f[f.length - 1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    };
    addEventListener("keydown", key, true);
    return () => { removeEventListener("keydown", key, true); before?.focus?.(); };
  }, [open]);
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-50 grid items-end bg-ink/75 sm:place-items-center sm:p-6" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}>
          <motion.div ref={ref} tabIndex={-1} role="dialog" aria-modal aria-label={title} onClick={(e) => e.stopPropagation()}
            className={`glass max-h-[88dvh] w-full overflow-y-auto rounded-t-3xl p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] outline-none sm:rounded-3xl ${wide ? "sm:max-w-3xl" : "sm:max-w-md"}`}
            initial={{ y: 40, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 24, opacity: 0 }} transition={{ duration: 0.35, ease: [0.22, 0.8, 0.24, 1] }}>
            <div className="mb-4 flex items-start justify-between gap-4"><h2 className="text-2xl">{title}</h2><IconButton label="Close" onClick={onClose} className="-mr-2 -mt-2"><X size={20} /></IconButton></div>
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export function Switch({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-5 py-3">
      <span><span className="block">{label}</span>{hint && <span className="mt-0.5 block text-sm text-ash">{hint}</span>}</span>
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} className="peer sr-only" />
      <span aria-hidden className="relative h-7 w-12 shrink-0 rounded-full bg-blush/15 transition-colors after:absolute after:left-1 after:top-1 after:size-5 after:rounded-full after:bg-cream after:transition-transform after:duration-300 peer-checked:bg-burgundy peer-checked:after:translate-x-5 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-rose" />
    </label>
  );
}

const minute = { get: () => Math.floor(Date.now() / 60_000), sub: (f: () => void) => { const t = setInterval(f, 5000); return () => clearInterval(t); } };
/** Current time to the minute; 0 while server-rendering so markup always matches. */
export const useMinute = () => useSyncExternalStore(minute.sub, minute.get, () => 0) * 60_000;
const second = { get: () => Math.floor(Date.now() / 1000), sub: (f: () => void) => { const t = setInterval(f, 1000); return () => clearInterval(t); } };
export const useSecond = () => useSyncExternalStore(second.sub, second.get, () => 0) * 1000;

export function Mark({ size = 28 }: { size?: number }) {
  return (
    <svg width={size * 1.45} height={size} viewBox="0 0 58 40" aria-hidden>
      <circle cx="20" cy="20" r="18" fill="#8a1c37" /><circle cx="38" cy="20" r="18" fill="#e8899a" />
      <path d="M29 4.4a18 18 0 0 1 0 31.2 18 18 0 0 1 0-31.2z" fill="#f5d5d3" />
    </svg>
  );
}
