import { expect, type Browser, type BrowserContext, type BrowserContextOptions, type Page } from "@playwright/test";

export const REEL = "a0000000-0000-4000-8000-0000000000ff";
export type Seat = { ctx: BrowserContext; page: Page };

/** Two separate browsers: an owner with an account in New York, a guest in Mumbai who only opened a link. */
export async function pair(browser: Browser, guestOptions: BrowserContextOptions = {}) {
  const [a, b] = await Promise.all([
    browser.newContext({ timezoneId: "America/New_York", viewport: { width: 1280, height: 800 } }),
    browser.newContext({ timezoneId: "Asia/Kolkata", viewport: { width: 1280, height: 800 }, ...guestOptions }),
  ]);
  const owner = { ctx: a, page: await a.newPage() }, guest = { ctx: b, page: await b.newPage() };
  await owner.page.goto("/signin");
  await owner.page.getByRole("button", { name: "Create an account" }).click();
  await owner.page.getByLabel("Your name").fill("Asha");
  await owner.page.getByLabel("Email").fill(`e2e-${crypto.randomUUID()}@example.com`);
  await owner.page.getByLabel("Password").fill("test-only-pass");
  await owner.page.getByRole("button", { name: "Create account" }).click();
  await owner.page.getByLabel("Name your room").fill("Test Cinema");
  await owner.page.getByRole("button", { name: "Open the room" }).click();
  await owner.page.waitForURL(/\/room\//);
  const field = owner.page.getByLabel("Invitation link");
  await expect(field).toHaveValue(/\/join\//);
  const link = await field.inputValue();
  await guest.page.goto(link);
  await guest.page.getByLabel("Your name").fill("Noor");
  await guest.page.getByRole("button", { name: "Come in" }).click();
  await guest.page.waitForURL(/\/room\//);
  const base = new URL(owner.page.url()).pathname;
  await expect(owner.page.getByText("Noor").first()).toBeVisible();
  return { owner, guest, link, base };
}

/** Owner presses Play on a film page; the guest taps Join on the banner. */
export async function startReel(owner: Seat, guest: Seat, base: string, film = REEL, startWithin = 25_000) {
  await owner.page.goto(`${base}/film/${film}`);
  await owner.page.getByRole("button", { name: "Play", exact: true }).click();
  await owner.page.waitForURL(/\/watch/);
  await guest.page.getByRole("link", { name: "Join" }).click();
  await guest.page.waitForURL(/\/watch/);
  await Promise.all([owner.page.waitForSelector("video"), guest.page.waitForSelector("video")]);
  await Promise.all([playing(owner.page, startWithin), playing(guest.page, startWithin)]);
}

export const video = (p: Page) => p.evaluate(() => { const v = document.querySelector("video")!; return { t: v.currentTime, at: Date.now(), paused: v.paused, ready: v.readyState, rate: v.playbackRate, h: v.videoHeight }; });
export const playing = (p: Page, timeout = 25_000) => expect.poll(async () => { const a = await video(p); await p.waitForTimeout(250); const b = await video(p); return !b.paused && b.t > a.t; }, { timeout }).toBe(true);
export const paused = (p: Page) => expect.poll(async () => (await video(p)).paused, { timeout: 10_000 }).toBe(true);

/** Seconds between the two screens, corrected for the moment each was read. */
export async function gap(a: Page, b: Page) {
  const [x, y] = await Promise.all([video(a), video(b)]);
  return Math.abs((x.t - x.at / 1000) - (y.t - y.at / 1000));
}
export async function wakeControls(p: Page) { await p.mouse.move(400, 300); await p.mouse.move(420, 310); }
