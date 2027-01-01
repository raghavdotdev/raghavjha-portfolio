import { probeLink, probeVideo } from "./probe";
import type { AddonPreparation } from "./addon-playback";
import type { Playable } from "./types";

/** Only probe the normal room-authorized playable. The provider's URL is never
 * passed to browser playback. Shared quality controls remain in the player. */
export async function probePreparedAddon(sourceId: string, prepared: AddonPreparation, signal?: AbortSignal) {
  if (prepared.kind !== "direct") return;
  const reply = await fetch(`/api/sources/${encodeURIComponent(sourceId)}`,{cache:"no-store",signal});
  if (!reply.ok) throw new Error("The existing authorized video is unavailable.");
  const actual = await reply.json() as Playable;
  const url = prepared.variantIndex === undefined ? actual.url : actual.variants[prepared.variantIndex]?.url;
  if (!url || actual.id !== sourceId || actual.kind !== prepared.playback) throw new Error("The source changed; refresh and try again.");
  if (actual.kind === "mp4") {
    const info = await probeVideo(url);
    if (!info.seekable || !Number.isFinite(info.duration) || info.duration <= 0 || !info.height)
      throw new Error("This video is not seekable or playable in this browser.");
  } else {
    const info = await probeLink(url,true);
    if (!info.duration || !Number.isFinite(info.duration) || info.duration <= 0)
      throw new Error("This stream is not a finished playable video.");
  }
  signal?.throwIfAborted();
  return (prepared.variantIndex===undefined ? actual.variants.find(v=>v.url===actual.url) : actual.variants[prepared.variantIndex])?.height;
}
