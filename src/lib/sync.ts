import type { PlaybackState } from "./types";

/** Where the film should be right now, given the shared state and the server's clock (ms). */
export function expectedPosition(s: Pick<PlaybackState, "playing" | "held" | "position" | "effective_at">, serverNow: number) {
  if (!s.playing || s.held) return s.position;
  return s.position + Math.max(0, (serverNow - Date.parse(s.effective_at)) / 1000);
}

export type Correction = { type: "none" } | { type: "rate"; rate: number } | { type: "seek" };

export const SEEK_THRESHOLD = 1.2;   // further out than this, jump
const NUDGE_START = 0.07;            // start gently correcting past this
const NUDGE_STOP = 0.025;            // and keep going until this close

/**
 * Small drift is corrected by playing up to 6% faster or slower, which nobody hears
 * (pitch is preserved). Large drift jumps. The two thresholds stop it flip-flopping.
 */
export function correction(drift: number, nudging: boolean): Correction {
  const off = Math.abs(drift);
  if (off > SEEK_THRESHOLD) return { type: "seek" };
  if (off < (nudging ? NUDGE_STOP : NUDGE_START)) return { type: "none" };
  const amount = Math.min(0.06, Math.max(0.02, off * 0.12));
  return { type: "rate", rate: drift > 0 ? 1 - amount : 1 + amount };
}

/** One clock sample: when we asked, what the server said, when we heard back. */
export type ClockSample = { sent: number; server: number; received: number };

/** The fastest round trip has the least room for error, so trust that one. */
export function clockOffset(samples: ClockSample[]) {
  const best = samples.reduce((a, b) => (b.received - b.sent < a.received - a.sent ? b : a));
  return best.server - (best.sent + best.received) / 2;
}

/** Realtime can deliver out of order; only ever move forward. */
export function newer(current: PlaybackState | null, incoming: PlaybackState) {
  return !current || incoming.version > current.version ? incoming : current;
}
