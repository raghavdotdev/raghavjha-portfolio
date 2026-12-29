import { expect, test } from "@playwright/test";
import { pair, playing, startReel, wakeControls } from "./helpers";

// Automated browsers on some Macs cannot open any capture device, so the microphone is a tone and
// the camera is a canvas. Everything after that point (signalling, WebRTC, playback) is real.
const fakeDevices = () => {
  navigator.mediaDevices.getUserMedia = async (c) => {
    if (c?.video) {
      const cv = Object.assign(document.createElement("canvas"), { width: 320, height: 240 }), g = cv.getContext("2d")!;
      setInterval(() => { g.fillStyle = `hsl(${(Date.now() / 20) % 360} 60% 50%)`; g.fillRect(0, 0, 320, 240); }, 66);
      return cv.captureStream(15);
    }
    const ctx = new AudioContext(), o = ctx.createOscillator(), d = ctx.createMediaStreamDestination();
    o.connect(d); o.start();
    return d.stream;
  };
};

test("voice call connects, ducks the film, and keeps video off until asked", async ({ browser }) => {
  const { owner, guest, base } = await pair(browser);
  await Promise.all([owner, guest].map((s) => s.ctx.addInitScript(fakeDevices)));
  await guest.page.reload();
  await startReel(owner, guest, base);
  const volume = () => owner.page.evaluate(() => document.querySelector("video")!.volume);

  await wakeControls(owner.page);
  await owner.page.getByRole("button", { name: "Start a voice call" }).click();
  await guest.page.getByRole("button", { name: /is on the line/ }).click();
  await wakeControls(owner.page);
  await owner.page.getByRole("button", { name: "Call controls" }).click();
  await expect(owner.page.getByText("Talking with Noor")).toBeVisible({ timeout: 20_000 });
  await expect.poll(volume, { timeout: 10_000 }).toBeLessThan(0.5);              // someone is making noise
  await expect(owner.page.getByLabel("Their camera")).toHaveCount(0);           // video stays off unless asked
  await playing(owner.page);

  // The person who ANSWERED turns their camera on: this renegotiates in the other direction.
  await wakeControls(guest.page);
  await guest.page.getByRole("button", { name: "Call controls" }).click();
  await guest.page.getByRole("button", { name: /Turn camera on/ }).click();
  await expect(owner.page.getByLabel("Their camera")).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => owner.page.getByLabel("Their camera").evaluate((v: HTMLVideoElement) => v.videoWidth), { timeout: 10_000 }).toBeGreaterThan(0);
  await expect.poll(() => guest.page.evaluate(() => JSON.parse(localStorage.getItem("afterhours:data") ?? "{}").voice), { timeout: 15_000 }).toBeGreaterThan(0);

  await wakeControls(owner.page);
  await owner.page.getByRole("button", { name: "Hang up" }).click();
  await expect.poll(volume).toBeGreaterThan(0.95);
});
