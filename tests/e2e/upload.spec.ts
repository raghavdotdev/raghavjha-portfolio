import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { expect, test } from "@playwright/test";
import { gap, pair, playing } from "./helpers";

test("an uploaded film is converted, stays private, and plays in sync", async ({ browser }) => {
  const { owner, guest, base } = await pair(browser);
  await owner.page.goto(`${base}/add`);
  await owner.page.getByRole("radio", { name: /Upload a file/ }).click();
  await owner.page.getByLabel("Video file").setInputFiles("tests/fixtures/own-copy.mp4");
  await owner.page.getByLabel(/I have the right/).check();
  await owner.page.getByRole("button", { name: "Add to our room" }).click();
  await owner.page.waitForURL(/\/film\//);
  await expect(owner.page.getByText(/Being converted/)).toBeVisible();
  const { stdout } = await promisify(execFile)("node", ["--env-file=.env.local", "media/worker.mjs", "--once"]);
  expect(stdout).toContain("ready");
  await owner.page.getByRole("button", { name: "Play", exact: true }).click();   // appears by itself
  await guest.page.getByRole("link", { name: "Join" }).click();
  await Promise.all([owner.page.waitForSelector("video"), guest.page.waitForSelector("video")]);
  await Promise.all([playing(owner.page), playing(guest.page)]);
  await expect.poll(() => gap(owner.page, guest.page), { timeout: 15_000 }).toBeLessThan(0.15);

  // Someone with their own account still cannot reach it.
  const id = await owner.page.evaluate(async () => (await (await fetch(location.pathname)).text(), performance.getEntriesByType("resource").map((e) => e.name.match(/\/api\/media\/([^/]+)/)?.[1]).find(Boolean)));
  expect((await owner.ctx.request.get(`/api/media/${id}/master.m3u8`)).status()).toBe(200);
  const other = await pair(browser);
  expect((await other.owner.ctx.request.get(`/api/media/${id}/master.m3u8`)).status()).toBe(404);
  expect((await other.owner.ctx.request.get(`/api/sources/${id}`)).status()).toBe(404);
  expect((await (await browser.newContext()).request.get(`http://localhost:3100/api/media/${id}/master.m3u8`)).status()).toBe(401);

  await owner.page.goto(`${base}/film/${id}`);
  await owner.page.getByRole("button", { name: "Remove film" }).click();
  await owner.page.getByRole("dialog").getByRole("button", { name: "Remove film" }).click();
  await owner.page.waitForURL(new RegExp(`${base}$`));
});
