import { expect, test } from "@playwright/test";
import { gap, pair, paused, playing, startReel, video, wakeControls } from "./helpers";

test("one person buffering pauses both, then both resume; and the option turns it off", async ({ browser }) => {
  const { owner, guest, base } = await pair(browser);
  await startReel(owner, guest, base);
  const release: (() => void)[] = [];
  let blocked = true;
  await guest.page.route(/\/samples\/.*\.ts$/, async (r) => { if (blocked) await new Promise<void>((ok) => release.push(ok)); await r.continue().catch(() => {}); });
  await owner.page.keyboard.press("k");
  await Promise.all([paused(owner.page), paused(guest.page)]);
  const scrub = owner.page.getByLabel("Position");
  await scrub.focus(); await scrub.press("End"); await owner.page.keyboard.press("Tab");
  // End parks on the last frame; go somewhere un-buffered instead.
  await owner.page.getByRole("button", { name: "Back 10 seconds" }).click();
  await owner.page.getByTestId("toggle").click();
  await expect(owner.page.getByTestId("waiting")).toContainText("Noor");
  await expect(guest.page.getByTestId("buffering")).toBeVisible();
  await expect(owner.page.getByTestId("partner-status")).toContainText("Buffering");
  await paused(owner.page);
  blocked = false; release.forEach((f) => f());
  await playing(owner.page);
  await expect(owner.page.getByTestId("waiting")).toBeHidden();

  // Now with the option off: the owner keeps going.
  await wakeControls(owner.page);
  await owner.page.getByTestId("toggle").click();
  await paused(owner.page);
  await owner.page.getByRole("button", { name: "Quality, sound and subtitles" }).click();
  await owner.page.getByText("Pause for both when one buffers").click();
  await guest.page.reload();
  await scrub.focus(); await scrub.press("Home"); await owner.page.keyboard.press("Tab");
  blocked = true;
  await owner.page.keyboard.press("k");
  await playing(owner.page);
  await expect(owner.page.getByTestId("waiting")).toBeHidden();
});

test("losing the internet and coming back catches up by itself", async ({ browser }) => {
  const { owner, guest, base } = await pair(browser);
  await startReel(owner, guest, base);
  await guest.ctx.setOffline(true);
  await expect(guest.page.getByText("Reconnecting to your room")).toBeVisible();
  await owner.page.keyboard.press("ArrowRight");   // changes the guest cannot hear
  await owner.page.waitForTimeout(1500);
  await owner.page.keyboard.press("k");
  await paused(owner.page);
  await guest.ctx.setOffline(false);
  await expect(guest.page.getByText("Reconnecting to your room")).toBeHidden({ timeout: 20_000 });
  await paused(guest.page);
  await expect.poll(async () => Math.abs((await video(owner.page)).t - (await video(guest.page)).t), { timeout: 15_000 }).toBeLessThan(0.1);
  await wakeControls(guest.page);
  await guest.page.getByTestId("toggle").click();
  await Promise.all([playing(owner.page), playing(guest.page)]);
  await expect.poll(() => gap(owner.page, guest.page), { timeout: 15_000 }).toBeLessThan(0.15);
});

test("closing the tab mid-buffer does not trap the other person", async ({ browser }) => {
  const { owner, guest, base } = await pair(browser);
  await startReel(owner, guest, base);
  await guest.page.route(/\.ts$/, () => {});
  await owner.page.keyboard.press("k"); await paused(owner.page);
  const scrub = owner.page.getByLabel("Position");
  await scrub.focus(); await scrub.press("End"); await owner.page.keyboard.press("Tab");
  await owner.page.getByRole("button", { name: "Back 10 seconds" }).click();
  await owner.page.getByTestId("toggle").click();
  await expect(owner.page.getByTestId("waiting")).toBeVisible();
  await guest.page.close();
  await playing(owner.page);
});
