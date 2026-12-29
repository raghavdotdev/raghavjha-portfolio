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
