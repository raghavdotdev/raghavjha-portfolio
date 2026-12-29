import { devices, expect, test } from "@playwright/test";
import { pair, startReel, video } from "./helpers";

test("phone: fits the screen, starts in low-data at 360p, counts and warns", async ({ browser }) => {
  const { defaultBrowserType: _, ...phone } = devices["Pixel 7"];
  void _;
  const { owner, guest, base } = await pair(browser, phone);
  for (const p of ["", "/browse", "/watchlist", "/plan", "/us", "/add", "/film/a0000000-0000-4000-8000-000000000001"]) {
    await guest.page.goto(base + p);
    await expect(guest.page.locator("h1").first()).toBeVisible();
    const over = await guest.page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(over, `${p || "/"} scrolls sideways`).toBeLessThanOrEqual(0);
  }
  await guest.page.goto(base);
  const levels: string[] = [];
  guest.page.on("request", (r) => { const m = r.url().match(/\/(\d+)p_\d+\.ts/); if (m) levels.push(m[1]); });
  await startReel(owner, guest, base);
  await guest.page.waitForTimeout(3000);
  expect(levels.length).toBeGreaterThan(0);
  expect(levels.every((l) => Number(l) <= 360), `loaded ${levels}`).toBe(true);
  expect((await video(guest.page)).h).toBeLessThanOrEqual(360);
  await guest.page.touchscreen.tap(200, 300);
  await expect(guest.page.getByTestId("data-used")).not.toHaveText("0 KB");
  await guest.page.getByRole("button", { name: "Quality, sound and subtitles" }).tap();
  for (const q of ["240p", "360p", "480p", "720p", "1080p"]) await expect(guest.page.getByRole("button", { name: q, exact: true })).toBeVisible();
  await guest.page.getByRole("button", { name: "240p", exact: true }).tap();
  await expect(guest.page.getByRole("button", { name: "Hindi" })).toBeVisible();
  await guest.page.getByRole("button", { name: "Hindi" }).tap();
  await expect(guest.page.getByRole("button", { name: "Hindi" })).toHaveAttribute("aria-pressed", "true");
  await guest.page.getByRole("button", { name: "English", exact: true }).last().tap();
  await expect.poll(() => guest.page.evaluate(() => [...document.querySelector("video")!.textTracks].some((t) => t.mode === "showing" && (t.cues?.length ?? 0) > 5))).toBe(true);

  await guest.page.evaluate(() => { const k = "afterhours:data", d = JSON.parse(localStorage.getItem(k)!); localStorage.setItem(k, JSON.stringify({ ...d, video: 1.65e9 })); });
  await guest.page.addInitScript(() => { const k = "afterhours:data", d = JSON.parse(localStorage.getItem(k)!); if (d.video < 1.6e9) localStorage.setItem(k, JSON.stringify({ ...d, video: 1.65e9 })); });
  await guest.page.goto(base);
  await expect(guest.page.getByRole("dialog", { name: /80% of your data budget/ })).toBeVisible();
});
