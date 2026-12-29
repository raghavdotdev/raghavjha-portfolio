import { expect, test } from "@playwright/test";
import { gap, pair, paused, playing, startReel, video, wakeControls } from "./helpers";

test("play, pause and seek stay matched, and either person can control", async ({ browser }) => {
  const { owner, guest, base } = await pair(browser);
  await startReel(owner, guest, base);
  await expect.poll(() => gap(owner.page, guest.page), { timeout: 15_000 }).toBeLessThan(0.15);

  await wakeControls(guest.page);
  await guest.page.getByTestId("toggle").click();
  await Promise.all([paused(owner.page), paused(guest.page)]);
  await expect.poll(async () => Math.abs((await video(owner.page)).t - (await video(guest.page)).t)).toBeLessThan(0.1);

  await owner.page.keyboard.press("ArrowRight");
  await owner.page.keyboard.press("k");
  await Promise.all([playing(owner.page), playing(guest.page)]);
  await expect.poll(() => gap(owner.page, guest.page), { timeout: 15_000 }).toBeLessThan(0.15);

  // Knock one screen three seconds off, then a little off. Both must come back on their own.
  await guest.page.evaluate(() => { document.querySelector("video")!.currentTime -= 3; });
  await expect.poll(() => gap(owner.page, guest.page), { timeout: 15_000 }).toBeLessThan(0.15);
  await guest.page.evaluate(() => { document.querySelector("video")!.currentTime += 0.5; });
  await expect.poll(() => gap(owner.page, guest.page), { timeout: 20_000 }).toBeLessThan(0.15);
  console.log("final gap", (await gap(owner.page, guest.page)).toFixed(3), "s");
});

test("the pause button on headphones pauses both", async ({ browser }) => {
  const { owner, guest, base } = await pair(browser);
  await startReel(owner, guest, base);
  await guest.page.evaluate(() => document.querySelector("video")!.pause());   // what the OS does
  await Promise.all([paused(owner.page), paused(guest.page)]);
  await expect(owner.page.getByTestId("toggle")).toHaveAccessibleName("Play for both");
});

test("refreshing mid-film comes back to the right second", async ({ browser }) => {
  const { owner, guest, base } = await pair(browser);
  await startReel(owner, guest, base);
  await guest.page.reload();
  // Chrome may want a fresh tap before it allows sound. If so, the other screen must wait for it.
  const tap = guest.page.getByTestId("tap-in");
  await Promise.race([tap.waitFor({ timeout: 10_000 }).catch(() => {}), playing(guest.page).catch(() => {})]);
  if (await tap.isVisible()) { await expect(owner.page.getByTestId("waiting")).toBeVisible(); await tap.click(); }
  await Promise.all([playing(owner.page), playing(guest.page)]);
  await expect.poll(() => gap(owner.page, guest.page), { timeout: 15_000 }).toBeLessThan(0.15);
});
