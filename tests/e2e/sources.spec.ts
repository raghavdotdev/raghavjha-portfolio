import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { expect, test, type Page } from "@playwright/test";
import { gap, pair, paused, playing, video, wakeControls, type Seat } from "./helpers";

process.loadEnvFile(".env.local");
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SECRET_KEY!, { auth: { persistSession: false } });

/** What you would do once in the SQL editor. */
async function makeAdmin(base: string) {
  const { data: room } = await db.from("rooms").select("owner_id").eq("id", base.split("/")[2]).single();
  const { data } = await db.auth.admin.getUserById(room!.owner_id);
  const { error } = await db.from("admins").insert({ email: data.user!.email! });
  expect(error).toBeNull();
  return () => db.from("admins").delete().eq("email", data.user!.email!);
}

/** Real MP4s of our own Sync Reel, on a pretend host that supports skipping like a real one. */
const files: Record<string, Buffer> = {};
test.beforeAll(() => {
  const dir = mkdtempSync(path.join(tmpdir(), "afterhours-"));
  const reel = "public/samples/sync-reel";
  for (const [name, q, extra] of [["240", "240p", []], ["720", "720p", []], ["short", "480p", ["-t", "20"]]] as const) {
    const out = path.join(dir, `${name}.mp4`);
    execFileSync("ffmpeg", ["-v", "error", "-i", `${reel}/${q}.m3u8`, "-i", `${reel}/eng.m3u8`, "-map", "0:v", "-map", "1:a", "-c", "copy", ...extra, "-movflags", "+faststart", out]);
    files[name] = readFileSync(out);
  }
  rmSync(dir, { recursive: true });
});
const host = (p: Page) => p.route("https://films.test/**", (r) => {
  const body = files[/(\w+)\.mp4/.exec(r.request().url())?.[1] ?? ""];
  const headers = { "Content-Type": "video/mp4", "Accept-Ranges": "bytes", "Access-Control-Allow-Origin": "*" };
  if (!body) return r.fulfill({ status: 404, headers });
  if (r.request().method() === "HEAD") return r.fulfill({ status: 200, headers: { ...headers, "Content-Length": String(body.length) } });
  const m = /bytes=(\d+)-(\d*)/.exec(r.request().headers().range ?? "bytes=0-")!;
  const from = +m[1], to = m[2] ? Math.min(+m[2], body.length - 1) : body.length - 1;
  return r.fulfill({ status: 206, body: body.subarray(from, to + 1), headers: { ...headers, "Content-Range": `bytes ${from}-${to}/${body.length}` } });
});

async function pickQuality(s: Seat, q: string) {
  await wakeControls(s.page);
  await s.page.getByRole("button", { name: "Quality, sound and subtitles" }).click();
  await s.page.getByRole("button", { name: q, exact: true }).click();
  await s.page.getByRole("button", { name: "Quality, sound and subtitles" }).click();
}
async function watch(owner: Seat, guest: Seat, within = 25_000) {
  await owner.page.getByRole("button", { name: "Play", exact: true }).click();
  await owner.page.waitForURL(/\/watch/);
  await guest.page.getByRole("link", { name: "Join" }).click();
  await Promise.all([owner.page.waitForSelector("video"), guest.page.waitForSelector("video")]);
  await Promise.all([playing(owner.page, within), playing(guest.page, within)]);
}
const together = (a: Seat, b: Seat) => expect.poll(() => gap(a.page, b.page), { timeout: 20_000 }).toBeLessThan(0.15);
/** Watches both screens for a while: a single good reading could be luck. */
async function staysTogether(a: Seat, b: Seat, label: string, seconds = 10) {
  await together(a, b);
  // Two paused screens would also look "in sync", so every reading has to be of moving pictures.
  const pauses: string[] = [];
  for (const [n, s] of [["first", a], ["second", b]] as const) s.page.on("request", (r) => { if (r.url().includes("set_playback") && r.postData()?.includes('"pause"')) pauses.push(`${n} screen sent ${r.postData()}`); });
  const gaps: number[] = [];
  for (let i = 0; i < seconds * 2; i++) {
    gaps.push(await gap(a.page, b.page));
    const [x, y] = await Promise.all([video(a.page), video(b.page)]);
    expect(x.paused || y.paused, `paused at ${x.t.toFixed(2)} and ${y.t.toFixed(2)}. ${pauses.join("; ") || "No pause sent while measuring"}`).toBe(false);
    await a.page.waitForTimeout(500);
  }
  const [x, y] = await Promise.all([video(a.page), video(b.page)]);
  console.log(`${label}: ${x.h}p and ${y.h}p for ${seconds} s, worst gap ${Math.max(...gaps).toFixed(3)} s`);
  expect(Math.max(...gaps)).toBeLessThan(0.25);
}

test("an administrator links MP4s to a film, and two people watch it at different sizes", async ({ browser }) => {
  test.setTimeout(120_000);
  const { owner, guest, base } = await pair(browser);
  await Promise.all([host(owner.page), host(guest.page)]);
  await owner.page.goto(`${base}/sources`);
  await expect(owner.page.getByRole("heading", { name: "Media sources" })).toHaveCount(0);   // owning a room is not enough
  const undo = await makeAdmin(base);
  try {
    await owner.page.goto(`${base}/us`);
    await owner.page.getByRole("link", { name: "Manage sources" }).click();
    await owner.page.getByLabel("Film title or TMDB ID").fill("charade");
    await owner.page.getByRole("button", { name: /Charade/ }).click();
    await owner.page.getByLabel("Licence or permission").fill("Our own reel");
    await owner.page.getByLabel(/I have the right/).check();
    const alert = owner.page.locator("main, body").getByRole("alert").filter({ hasText: /\w/ }).first();
    const check = owner.page.getByRole("button", { name: "Check links" });
    await owner.page.getByLabel("MP4 link 1").fill("https://films.test/missing.mp4");
    await check.click();
    await expect(alert).toContainText("cannot play that");
    await owner.page.getByLabel("MP4 link 1").fill("https://films.test/720.mp4");
    await owner.page.getByRole("button", { name: "Add another quality" }).click();
    await owner.page.getByLabel("MP4 link 2").fill("https://films.test/short.mp4");
    await check.click();
    await expect(alert).toContainText("different lengths");
    await owner.page.getByLabel("MP4 link 2").fill("https://films.test/240.mp4");
    await owner.page.getByLabel("Subtitle files").setInputFiles({ name: "reel.srt", mimeType: "text/plain", buffer: Buffer.from("1\n00:00:00,000 --> 00:00:59,000\nनमस्ते\n") });
    await owner.page.getByLabel("Language of reel.srt").selectOption("hi");
    await check.click();
    await expect(owner.page.getByText(/^240p, about/)).toBeVisible();
    await expect(owner.page.getByText(/^720p, about/)).toBeVisible();
    await owner.page.getByRole("button", { name: "Save link" }).click();
    await expect(owner.page.getByRole("list", { name: "Linked films" })).toContainText("MP4, 240p, 720p");

    // It is stored: a fresh load finds it from the catalogue, ahead of the built-in Charade.
    await owner.page.goto(`${base}/title/movie/4808`);
    await owner.page.getByRole("link", { name: "Ready to play" }).click();
    await owner.page.waitForURL(/\/film\//);
    const id = owner.page.url().split("/film/")[1];
    expect(id).not.toMatch(/^a0000000/);

    // The other person can watch it but not manage it.
    await guest.page.goto(`${base}/us`);
    await expect(guest.page.getByRole("heading", { name: "Settings" })).toBeVisible();
    await expect(guest.page.getByRole("link", { name: "Manage sources" })).toHaveCount(0);
    expect((await guest.ctx.request.delete(`/api/sources/${id}`)).status()).toBe(403);
    expect((await guest.ctx.request.post("/api/admin/sources", { data: {} })).status()).toBe(403);
    await guest.page.goto(`${base}/sources`);
    await expect(guest.page.getByRole("heading", { name: "Media sources" })).toHaveCount(0);
    await guest.page.goto(base);

    await watch(owner, guest);
    await pickQuality(owner, "720p"); await pickQuality(guest, "240p");
    await expect.poll(async () => [(await video(owner.page)).h, (await video(guest.page)).h]).toEqual([720, 240]);
    await staysTogether(owner, guest, "MP4");

    await wakeControls(guest.page);
    await guest.page.getByTestId("toggle").click();
    await Promise.all([paused(owner.page), paused(guest.page)]);
    await expect.poll(async () => Math.abs((await video(owner.page)).t - (await video(guest.page)).t)).toBeLessThan(0.1);
    await owner.page.keyboard.press("ArrowRight");
    await owner.page.keyboard.press("k");
    await Promise.all([playing(owner.page), playing(guest.page)]);
    await together(owner, guest);

    await guest.page.getByRole("button", { name: "Quality, sound and subtitles" }).click();
    await guest.page.getByRole("button", { name: "Hindi", exact: true }).click();
    await expect.poll(() => guest.page.evaluate(() => [...document.querySelector("video")!.textTracks].some((t) => t.mode === "showing" && (t.cues?.[0] as VTTCue | undefined)?.text === "नमस्ते"))).toBe(true);

    await owner.page.goto(`${base}/sources`);
    await owner.page.getByRole("button", { name: "Remove Charade" }).click();
    await owner.page.getByRole("dialog").getByRole("button", { name: "Remove link" }).click();
    await expect(owner.page.getByRole("list", { name: "Linked films" })).toHaveCount(0);
  } finally { await undo(); }
});

// Big Buck Bunny, (c) Blender Foundation, CC BY 3.0, streamed for real from Mux.
test("a real openly licensed film over HLS stays in sync at 1080p and 240p", async ({ browser }) => {
  test.skip(!!process.env.SKIP_REMOTE, "remote films skipped");
  test.setTimeout(150_000);
  const { owner, guest, base } = await pair(browser);
  const undo = await makeAdmin(base);
  try {
    await owner.page.goto(`${base}/sources`);
    await owner.page.getByLabel("Film title or TMDB ID").fill("10378");
    await owner.page.getByRole("button", { name: /Big Buck Bunny/ }).click();
    await owner.page.getByRole("radio", { name: "HLS stream" }).click();
    await owner.page.getByLabel(/HLS playlist/).fill("https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8");
    await owner.page.getByLabel("Licence or permission").fill("CC BY 3.0, Blender Foundation");
    await owner.page.getByLabel(/I have the right/).check();
    await owner.page.getByRole("button", { name: "Check links" }).click();
    await expect(owner.page.getByText(/^1080p, about/)).toBeVisible({ timeout: 30_000 });
    await owner.page.getByRole("button", { name: "Save link" }).click();
    await owner.page.getByRole("list", { name: "Linked films" }).getByRole("link", { name: /Big Buck Bunny/ }).click();
    await watch(owner, guest, 60_000);
    await pickQuality(owner, "1080p"); await pickQuality(guest, "240p");
    await expect.poll(async () => (await video(owner.page)).h, { timeout: 40_000 }).toBe(1080);
    await expect.poll(async () => (await video(guest.page)).h, { timeout: 40_000 }).toBeLessThan(300);
    await staysTogether(owner, guest, "HLS", 15);
  } finally { await undo(); }
});
