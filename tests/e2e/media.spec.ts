import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { gap, pair, playing, startReel, wakeControls } from "./helpers";

const clip = readFileSync("tests/fixtures/own-copy.mp4");
/** Stands in for archive.org, with the byte ranges browsers need in order to seek. */
const fakeArchive = (p: Page) => p.route("https://archive.org/download/**", (r) => {
  const m = /bytes=(\d+)-(\d*)/.exec(r.request().headers().range ?? "bytes=0-")!;
  const from = +m[1], to = m[2] ? Math.min(+m[2], clip.length - 1) : clip.length - 1;
  return r.fulfill({ status: 206, body: clip.subarray(from, to + 1), headers: { "Content-Type": "video/mp4", "Accept-Ranges": "bytes", "Content-Range": `bytes ${from}-${to}/${clip.length}` } });
});

test("low-data mode changes an MP4's size mid-film without losing the place", async ({ browser }) => {
  const { owner, guest, base } = await pair(browser);
  await Promise.all([fakeArchive(owner.page), fakeArchive(guest.page)]);
  const film = await owner.page.evaluate(async () => {
    for (let i = 1; i <= 9; i++) {
      const id = `a0000000-0000-4000-8000-00000000000${i}`, j = await (await fetch(`/api/sources/${id}`)).json();
      const small = j.variants?.filter((v: { height: number }) => v.height <= 360).pop(), big = j.variants?.at(-1);
      if (small && big && big.height > 360) return { id, small: small.url as string, big: big.url as string };
    }
    return null;
  });
  if (!film) throw new Error("no library film offers both a small and a large MP4");
  // Low-data mode starts on for the guest (Indian time zone) and off for the owner (US).
  await startReel(owner, guest, base, film.id);
  const now = (p: Page) => p.evaluate(() => { const v = document.querySelector("video")!; return { src: v.currentSrc, t: v.currentTime }; });
  const before = await now(guest.page);
  expect(before.src).toBe(film.small);

  await wakeControls(guest.page);
  await guest.page.getByRole("button", { name: "Quality, sound and subtitles" }).click();
  const low = guest.page.getByRole("switch", { name: /Low-data mode/ });
  for (const want of [film.big, film.small]) {
    await low.locator("..").click();
    await expect.poll(async () => (await now(guest.page)).src).toBe(want);
    await playing(guest.page);
    expect((await now(guest.page)).t).toBeGreaterThan(before.t);
  }
  // It is a per-device setting: the other screen keeps its own size and keeps playing.
  expect((await now(owner.page)).src).toBe(film.big);
  await playing(owner.page);
  await expect.poll(() => gap(owner.page, guest.page), { timeout: 20_000 }).toBeLessThan(0.15);
});

test("Stremio sits in Settings and only links out", async ({ browser }) => {
  const { guest, base } = await pair(browser);
  await guest.page.goto(`${base}/us`);
  await expect(guest.page.getByRole("heading", { name: "External integrations" })).toBeVisible();
  await expect(guest.page.getByRole("link", { name: "Open Stremio app" })).toHaveAttribute("href", "stremio:///board");
  await expect(guest.page.getByRole("link", { name: "Stremio on the web" })).toHaveAttribute("href", "https://web.stremio.com/");
});
