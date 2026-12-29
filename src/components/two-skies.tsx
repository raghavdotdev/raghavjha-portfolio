"use client";
import { city, timeIn } from "@/lib/format";
import type { Profile } from "@/lib/types";
import { useMinute } from "./ui";

// What the sky looks like at each hour, tuned to the palette rather than to meteorology.
const SKY: [number, string, string][] = [
  [0, "#1b0d1f", "#080506"], [5, "#3b1530", "#160a14"], [6.5, "#d9788a", "#5b1c35"], [8, "#f0b49c", "#b05a5c"],
  [12, "#f7dcc4", "#d99a7c"], [16, "#f2b98f", "#b3584a"], [18.5, "#e0607c", "#5b1230"], [20, "#5d1a35", "#200c18"], [24, "#1b0d1f", "#080506"],
];
const mix = (a: string, b: string, t: number) => "#" + [1, 3, 5].map((i) =>
  Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, "0")).join("");

function sky(tz: string, at: number) {
  const [h, m] = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: tz }).format(at).split(":").map(Number);
  const x = h + m / 60;
  const i = SKY.findIndex((s, n) => x >= s[0] && x < SKY[n + 1][0]);
  const [a, b] = [SKY[i], SKY[i + 1]];
  const t = (x - a[0]) / (b[0] - a[0]);
  return [mix(a[1], b[1], t), mix(a[2], b[2], t)];
}

/** Two discs, one per person, each the colour of the sky where they are. They drift together when both are here. */
export function TwoSkies({ me, partner, together }: { me: Profile; partner: Profile | null; together: boolean }) {
  const now = useMinute();
  if (!now) return <div className="h-20" />;
  const [a1, a2] = sky(me.time_zone, now);
  const [b1, b2] = partner ? sky(partner.time_zone, now) : ["#1a1012", "#0d0809"];
  const gap = together ? 13 : 27;
  return (
    <div className="flex items-center gap-5">
      <svg viewBox="0 0 120 64" className="h-16 w-30 shrink-0" aria-hidden>
        <defs>
          <linearGradient id="sky-a" x1="0" y1="1" x2="0" y2="0"><stop stopColor={a1} /><stop offset="1" stopColor={a2} /></linearGradient>
          <linearGradient id="sky-b" x1="0" y1="1" x2="0" y2="0"><stop stopColor={b1} /><stop offset="1" stopColor={b2} /></linearGradient>
        </defs>
        <circle r="28" cx={60 - gap} cy="32" fill="url(#sky-a)" stroke="#f5d5d3" strokeOpacity="0.35" style={{ transition: "cx 1.6s var(--ease-screen)" }} />
        <circle r="28" cx={60 + gap} cy="32" fill="url(#sky-b)" fillOpacity="0.88" stroke="#f5d5d3" strokeOpacity="0.35" strokeDasharray={partner ? undefined : "3 4"} style={{ transition: "cx 1.6s var(--ease-screen)" }} />
      </svg>
      <dl className="grid grid-cols-[auto_auto] gap-x-6 text-sm">
        <div><dt className="text-ash">You, {city(me.time_zone)}</dt><dd className="font-title text-2xl tabular-nums">{timeIn(me.time_zone, now)}</dd></div>
        {partner && <div><dt className="text-ash">{partner.display_name}, {city(partner.time_zone)}</dt><dd className="font-title text-2xl tabular-nums">{timeIn(partner.time_zone, now)}</dd></div>}
      </dl>
    </div>
  );
}
