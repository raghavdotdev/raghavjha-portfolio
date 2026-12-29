import { handler, requireUser } from "@/lib/api";

/** Connection servers for voice. TURN credentials are short-lived and minted per call. */
export const GET = handler(async () => {
  await requireUser();
  const iceServers: RTCIceServer[] = [{ urls: ["stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"] }];
  let relay = false;
  const { CLOUDFLARE_TURN_KEY_ID: id, CLOUDFLARE_TURN_API_TOKEN: token, TURN_URLS, TURN_USERNAME, TURN_CREDENTIAL } = process.env;
  if (id && token) {
    try {
      const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${id}/credentials/generate-ice-servers`, {
        method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ ttl: 6 * 3600 }), signal: AbortSignal.timeout(8000), cache: "no-store",
      });
      if (!r.ok) throw new Error(`Cloudflare TURN answered ${r.status}`);
      iceServers.push(...[(await r.json()).iceServers].flat());
      relay = true;
    } catch (e) { console.error(e); }
  } else if (TURN_URLS) {
    iceServers.push({ urls: TURN_URLS.split(",").map((s) => s.trim()), username: TURN_USERNAME, credential: TURN_CREDENTIAL });
    relay = true;
  }
  return Response.json({ iceServers, relay }, { headers: { "Cache-Control": "no-store" } });
});
