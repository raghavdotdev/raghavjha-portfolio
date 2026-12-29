"use client";
import { addUsage } from "./data-usage";

export type VoiceSnapshot = {
  on: boolean; connecting: boolean; connected: boolean; muted: boolean; camera: boolean;
  remoteVideo: MediaStream | null; localVideo: MediaStream | null; relay: boolean; error: string | null;
};
export type Signal = { hello?: true; bye?: true; description?: RTCSessionDescriptionInit; candidate?: RTCIceCandidateInit | null };
export const VOICE_OFF: VoiceSnapshot = {
  on: false, connecting: false, connected: false, muted: false, camera: false,
  remoteVideo: null, localVideo: null, relay: false, error: null,
};

const AUDIO_BPS = 20_000;   // about 9 MB an hour each way
const VIDEO_BPS = 120_000;

/** Tell Opus to be frugal: mono, ~20 kbps, and near-silent when nobody is speaking. */
function frugalOpus(sdp: string) {
  const pt = sdp.match(/a=rtpmap:(\d+) opus\/48000/)?.[1];
  if (!pt) return sdp;
  const want = `usedtx=1;useinbandfec=1;stereo=0;maxaveragebitrate=${AUDIO_BPS}`;
  return new RegExp(`a=fmtp:${pt} `).test(sdp)
    ? sdp.replace(new RegExp(`(a=fmtp:${pt} [^\\r\\n]*)`), `$1;${want}`)
    : sdp.replace(new RegExp(`(a=rtpmap:${pt} opus[^\\r\\n]*)`), `$1\r\na=fmtp:${pt} ${want}`);
}

/**
 * One-to-one call using the "perfect negotiation" pattern. Whoever joins says hello; whoever
 * was already there starts a fresh connection and makes the offer. Media goes directly between
 * the two devices; only the handshake uses the room channel.
 */
export class Voice {
  snapshot = VOICE_OFF;
  private pc: RTCPeerConnection | null = null;
  private mic: MediaStream | null = null;
  private cam: MediaStream | null = null;
  private audio: HTMLAudioElement | null = null;
  private ice: RTCConfiguration = {};
  private makingOffer = false;
  private ignoreOffer = false;
  private mayOffer = true;
  private pending: RTCIceCandidateInit[] = [];
  private ctx: AudioContext | null = null;
  private meters: { node: AnalyserNode; buf: Float32Array<ArrayBuffer>; local: boolean }[] = [];
  private timer: ReturnType<typeof setInterval> | undefined;
  private lastLoud = 0;
  private counted = 0;
  private ticks = 0;
  private volume = 1;
  speaking = false;

  constructor(private polite: boolean, private send: (s: Signal) => void,
    private onChange: (s: VoiceSnapshot) => void, private onSpeaking: (v: boolean) => void) {}

  private set(p: Partial<VoiceSnapshot>) { this.snapshot = { ...this.snapshot, ...p }; this.onChange(this.snapshot); }

  async start() {
    if (this.snapshot.on || this.snapshot.connecting) return;
    this.set({ connecting: true, error: null });
    const hint = setTimeout(() => this.set({ error: "Your browser is asking to use the microphone. Choose Allow to start the call." }), 2500);
    try {
      this.mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    } catch (e) {
      const denied = (e as Error).name === "NotAllowedError";
      this.set({ connecting: false, error: denied ? "Your browser is blocking the microphone. Allow it in the address bar, then try again." : "No microphone was found." });
      return;
    } finally { clearTimeout(hint); }
    this.set({ error: null });
    try {
      const r = await fetch("/api/rtc");
      if (r.ok) { const j = await r.json(); this.ice = { iceServers: j.iceServers }; this.set({ relay: j.relay }); }
    } catch { /* a direct connection may still work */ }
    this.audio = new Audio();
    this.audio.autoplay = true;
    this.audio.volume = this.volume;
    this.ctx = new AudioContext();
    this.meter(this.mic, true);
    this.timer = setInterval(() => this.tick(), 100);
    this.set({ on: true, connecting: false, muted: false });
    this.send({ hello: true });
  }

  stop(tell = true) {
    if (tell && this.snapshot.on) this.send({ bye: true });
    this.closePeer();
    this.mic?.getTracks().forEach((t) => t.stop());
    this.cam?.getTracks().forEach((t) => t.stop());
    void this.ctx?.close();
    clearInterval(this.timer);
    this.mic = this.cam = this.ctx = this.audio = null;
    this.meters = [];
    this.setSpeaking(false);
    this.snapshot = VOICE_OFF;
    this.onChange(this.snapshot);
  }

  setMuted(muted: boolean) { this.mic?.getAudioTracks().forEach((t) => (t.enabled = !muted)); this.set({ muted }); }
  setVolume(v: number) { this.volume = v; if (this.audio) this.audio.volume = v; }

  async setCamera(on: boolean) {
    if (!this.snapshot.on) return;
    if (!on) {
      this.cam?.getTracks().forEach((t) => {
        t.stop();
        const s = this.pc?.getSenders().find((x) => x.track === t);
        if (s) this.pc?.removeTrack(s);
      });
      this.cam = null;
      this.set({ camera: false, localVideo: null });
      return;
    }
    try { this.cam = await navigator.mediaDevices.getUserMedia({ video: { width: 320, height: 240, frameRate: 15 } }); }
    catch { this.set({ error: "The camera could not be opened." }); return; }
    this.cam.getTracks().forEach((t) => this.pc?.addTrack(t, this.cam!));
    this.set({ camera: true, localVideo: this.cam });
  }

  /** After the room reconnects, check the call survived. */
  nudge() { if (this.snapshot.on && this.pc?.connectionState !== "connected") this.send({ hello: true }); }

  async receive(s: Signal) {
    if (!this.snapshot.on) return;
    if (s.hello) { this.openPeer(); return; }
    if (s.bye) { this.closePeer(); return; }
    if (s.description && !this.pc) this.openPeer(false);
    const pc = this.pc;
    if (!pc) return;
    try {
      if (s.description) {
        const collision = s.description.type === "offer" && (this.makingOffer || pc.signalingState !== "stable");
        this.ignoreOffer = !this.polite && collision;
        if (this.ignoreOffer) return;
        await pc.setRemoteDescription(s.description);
        for (const c of this.pending.splice(0)) await pc.addIceCandidate(c);
        if (s.description.type === "offer") {
          const answer = await pc.createAnswer();
          answer.sdp = frugalOpus(answer.sdp!);
          this.mayOffer = true;
          await pc.setLocalDescription(answer);
          this.send({ description: pc.localDescription!.toJSON() });
        }
      } else if (s.candidate) {
        if (!pc.remoteDescription) this.pending.push(s.candidate);
        else await pc.addIceCandidate(s.candidate);
      }
    } catch (e) { if (!this.ignoreOffer) console.warn("voice signalling", e); }
  }

  private openPeer(offer = true) {
    this.closePeer();
    this.mayOffer = offer;
    const pc = (this.pc = new RTCPeerConnection(this.ice));
    pc.onnegotiationneeded = async () => {
      if (!this.mayOffer) return;   // still answering; the browser asks again afterwards if needed
      try {
        this.makingOffer = true;
        const o = await pc.createOffer();
        if (pc.signalingState !== "stable") return;
        o.sdp = frugalOpus(o.sdp!);
        await pc.setLocalDescription(o);
        this.send({ description: pc.localDescription!.toJSON() });
      } catch (e) { console.warn("voice offer", e); } finally { this.makingOffer = false; }
    };
    pc.onicecandidate = ({ candidate }) => candidate && this.send({ candidate: candidate.toJSON() });
    pc.ontrack = ({ track, streams }) => {
      const stream = streams[0] ?? new MediaStream([track]);
      if (track.kind === "audio") {
        if (this.audio) { this.audio.srcObject = stream; void this.audio.play().catch(() => {}); }
        this.meter(stream, false);
      } else {
        this.set({ remoteVideo: stream });
        stream.onremovetrack = track.onended = () => this.set({ remoteVideo: null });
      }
    };
    pc.onconnectionstatechange = () => {
      if (this.pc !== pc) return;
      const state = pc.connectionState;
      this.set({ connected: state === "connected" });
      if (state === "connected") this.limitBitrate();
      if (state === "failed") {
        this.set({ error: this.snapshot.relay ? "The call dropped. Reconnecting…" : "Your networks would not connect directly. This room needs a TURN relay for calls (see the setup guide)." });
        pc.restartIce();
      } else if (state === "connected") this.set({ error: null });
    };
    this.mic?.getTracks().forEach((t) => pc.addTrack(t, this.mic!));
    this.cam?.getTracks().forEach((t) => pc.addTrack(t, this.cam!));
  }

  private limitBitrate() {
    for (const s of this.pc?.getSenders() ?? []) {
      if (!s.track) continue;
      const p = s.getParameters();
      if (!p.encodings?.length) continue;
      p.encodings[0].maxBitrate = s.track.kind === "audio" ? AUDIO_BPS : VIDEO_BPS;
      void s.setParameters(p).catch(() => {});
    }
  }

  private closePeer() {
    if (this.pc) { this.pc.onconnectionstatechange = null; this.pc.onicecandidate = null; this.pc.ontrack = null; this.pc.close(); }
    this.pc = null; this.pending = []; this.counted = 0; this.makingOffer = false;
    this.meters = this.meters.filter((m) => m.local);
    if (this.snapshot.on) this.set({ connected: false, remoteVideo: null });
  }

  private meter(stream: MediaStream, local: boolean) {
    if (!this.ctx) return;
    this.meters = this.meters.filter((m) => m.local !== local);
    const node = this.ctx.createAnalyser();
    node.fftSize = 512;
    this.ctx.createMediaStreamSource(stream).connect(node);
    this.meters.push({ node, buf: new Float32Array(node.fftSize), local });
  }

  private setSpeaking(v: boolean) { if (v !== this.speaking) { this.speaking = v; this.onSpeaking(v); } }

  private tick() {
    const now = Date.now();
    for (const m of this.meters) {
      if (m.local && this.snapshot.muted) continue;
      m.node.getFloatTimeDomainData(m.buf);
      let sum = 0;
      for (const x of m.buf) sum += x * x;
      if (Math.sqrt(sum / m.buf.length) > 0.02) this.lastLoud = now;
    }
    this.setSpeaking(this.snapshot.connected && now - this.lastLoud < 900);
    if (++this.ticks % 50 === 0) void this.count();
  }

  private async count() {
    const pc = this.pc;
    if (!pc) return;
    let total = 0;
    (await pc.getStats()).forEach((r) => {
      if (r.type === "transport") total += (r.bytesSent ?? 0) + (r.bytesReceived ?? 0);
    });
    if (pc !== this.pc) return;
    if (this.counted && total > this.counted) addUsage("voice", total - this.counted);
    this.counted = total;
  }
}
