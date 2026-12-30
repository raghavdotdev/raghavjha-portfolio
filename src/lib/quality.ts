export const RUNGS = [240, 360, 480, 720, 1080] as const;

/**
 * Names a stream's levels 240p…1080p. Widescreen films have odd heights (1920×804 is still
 * "1080p") and some streams use odd sizes (512×288), so match on both axes and never let
 * two levels share a name.
 */
export function labelLevels(levels: { width: number; height: number }[]): number[] {
  const order = levels.map((l, i) => ({ i, size: Math.max(l.height, (l.width * 9) / 16) })).sort((a, b) => a.size - b.size);
  const out: number[] = new Array(levels.length);
  let floor = 0;
  for (const { i, size } of order) {
    const options = RUNGS.filter((r) => r > floor);
    const best = options.length
      ? options.reduce((a, b) => (Math.abs(Math.log(b / size)) < Math.abs(Math.log(a / size)) ? b : a))
      : Math.round(size);
    out[i] = floor = best;
  }
  return out;
}

/** Best option at or under the cap; if everything is bigger, the smallest there is. */
export function pickUnder<T extends { height: number }>(options: T[], cap: number): T | undefined {
  const sorted = [...options].sort((a, b) => a.height - b.height);
  return sorted.filter((o) => o.height <= cap).pop() ?? sorted[0];
}

export const estimateBytes = (kbps: number, seconds: number) => (kbps * 1000 * seconds) / 8;


/** Unknown bitrate/duration is not zero data. File sizes take precedence over estimates. */
export function renditionBytes(r: { bytes?: number; kbps: number }, duration: number | null): number | null {
  if (typeof r.bytes === "number" && Number.isFinite(r.bytes) && r.bytes > 0) return r.bytes;
  return duration && Number.isFinite(duration) && duration > 0 && Number.isFinite(r.kbps) && r.kbps > 0
    ? estimateBytes(r.kbps, duration) : null;
}

export function watchEstimate(source: {
  provider: string; duration_s: number | null; renditions: { height: number; kbps: number; bytes?: number }[];
}, cap: number, from = 0): { height: number | null; bytes: number } | null {
  if (source.provider === "local") return { height: null, bytes: 0 };
  const r = pickUnder(source.renditions, cap);
  if (!r) return null;
  const full = renditionBytes(r, source.duration_s);
  if (full === null) return null;
  const duration = source.duration_s;
  const fraction = duration && duration > 0 ? Math.max(0, 1 - Math.max(0, from) / duration) : 1;
  return { height: r.height, bytes: full * fraction };
}
