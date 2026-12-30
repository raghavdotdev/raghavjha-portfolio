import { expect, test, type Page } from "@playwright/test";
import { pair } from "./helpers";

const scripts = async (p: Page) => p.evaluate(() => [...document.scripts].filter((s) => !s.noModule).map((s) => s.src).filter((s) => s.includes("/_next/")));
const works = async (p: Page) => {
  await p.getByRole("button", { name: "Create an account" }).click();
  await expect(p.getByLabel("Your name")).toBeVisible();
};

test("a script that fails to download once does not leave a dead page", async ({ browser }) => {
  const first = await browser.newPage();
  await first.goto("/signin");
  const all = await scripts(first);
  expect(all.length).toBeGreaterThan(4);
  await Promise.all(all.map(async (src) => {
    const p = await (await browser.newContext()).newPage();
    let n = 0;
    await p.route(src, (r) => (n++ ? r.continue() : r.abort()));
    let loads = 0;
    p.on("domcontentloaded", () => loads++);
    await p.goto("/signin");
    await expect.poll(() => loads, { message: `${src} asked for ${n} times` }).toBeGreaterThan(1);
    await works(p);
    expect(n, src).toBeGreaterThan(1);
  }));
});

test("it stops trying when the script never arrives", async ({ browser }) => {
  test.setTimeout(60_000);
  const p = await browser.newPage();
  await p.goto("/signin");
  const [src] = (await scripts(p)).slice(-1);
  await p.route(src, (r) => r.abort());
  let loads = 0;
  p.on("domcontentloaded", () => loads++);
  await p.reload();
  await expect.poll(() => loads, { timeout: 30_000 }).toBe(5);
  await p.waitForTimeout(12_000);
  expect(loads).toBe(5);
  await expect(p.getByRole("alert").getByRole("button", { name: "Reload" })).toBeVisible();   // and says so
  await p.unroute(src);
  await p.getByRole("alert").getByRole("button", { name: "Reload" }).click();
  await works(p);
});

test("a failed download while moving around the room recovers by itself", async ({ browser }) => {
  const { owner, base } = await pair(browser);
  const p = owner.page;
  await p.goto(base);
  await expect(p.getByRole("link", { name: "Watchlist" }).first()).toBeVisible();
  const known = new Set(await scripts(p));
  // Break every script this page has not already got, until the browser has reloaded.
  let broken = 0, fixed = false;
  await p.route("**/_next/**/*.js", (r) => (fixed || known.has(r.request().url()) ? r.continue() : (broken++, r.abort())));
  p.on("domcontentloaded", () => { fixed = true; });
  await p.getByRole("link", { name: "Settings" }).click();
  await expect(p.getByRole("heading", { name: "Settings" })).toBeVisible({ timeout: 20_000 });
  await p.getByLabel("Room name").fill("Still working");
  await p.getByRole("button", { name: "Rename" }).click();
  await expect(p.getByText("Room renamed.")).toBeVisible();
  console.log("scripts broken on the way:", broken);
});
