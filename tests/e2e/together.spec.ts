import { expect, test } from "@playwright/test";
import { pair, startReel } from "./helpers";

test("chat and reactions", async ({ browser }) => {
  const { owner, guest, base } = await pair(browser);
  await startReel(owner, guest, base);
  await owner.page.getByRole("button", { name: /^Chat/ }).click();
  await guest.page.getByRole("button", { name: /^Chat/ }).click();
  await owner.page.getByLabel("Message", { exact: true }).fill("can you hear the beeps?");
  await owner.page.keyboard.press("Enter");
  await expect(guest.page.getByText("can you hear the beeps?")).toBeVisible();
  await owner.page.getByRole("button", { name: "React", exact: true }).click();
  await owner.page.getByRole("button", { name: "React 🍿" }).click();
  await expect(guest.page.getByTestId("reaction").first()).toHaveText("🍿");

});

test("shared watchlist and planning across time zones", async ({ browser }) => {
  const { owner, guest, base } = await pair(browser);
  await Promise.all([owner.page.goto(`${base}/watchlist`), guest.page.goto(`${base}/film/a0000000-0000-4000-8000-000000000001`)]);
  await guest.page.getByRole("button", { name: "Watchlist" }).click();
  await expect(owner.page.getByRole("heading", { name: "Charade" })).toBeVisible();
  await expect(owner.page.getByText("Noor's pick")).toBeVisible();

  await Promise.all([owner.page.goto(`${base}/plan`), guest.page.goto(`${base}/plan`)]);
  await owner.page.getByLabel("What are you watching?").fill("Charade");
  await owner.page.getByLabel(/When, in your time \(New York\)/).fill("2027-07-10T21:30");
  await expect(owner.page.getByTestId("zone-preview")).toContainText("7:00 AM");
  await owner.page.getByRole("button", { name: "Save the date" }).click();
  await expect(guest.page.getByText(/7:00 AM for you/)).toBeVisible();
});

test("a third person is turned away; a guest who lost their cookies is not", async ({ browser }) => {
  const { owner, guest, link, base } = await pair(browser);
  const stranger = await (await browser.newContext()).newPage();
  await stranger.goto(base);
  await stranger.waitForURL(/signin/);
  await guest.ctx.clearCookies();
  await guest.page.goto(link);
  await guest.page.getByRole("button", { name: "Continue as Noor" }).click();
  await guest.page.waitForURL(/\/room\//);
  await expect(owner.page.getByText("Noor").first()).toBeVisible();
});

test("each with their own copy of the file", async ({ browser }) => {
  const { owner, guest, base } = await pair(browser);
  const file = "tests/fixtures/own-copy.mp4";
  await owner.page.goto(`${base}/add`);
  await owner.page.getByRole("radio", { name: /We both have the file/ }).click();
  await owner.page.getByLabel("Video file").setInputFiles(file);
  await owner.page.getByLabel(/I have the right/).check();
  await owner.page.getByRole("button", { name: "Add to our room" }).click();
  await owner.page.waitForURL(/\/film\//);
  await owner.page.getByRole("button", { name: "Play", exact: true }).click();
  await owner.page.getByLabel("Choose file").setInputFiles(file);
  await guest.page.getByRole("link", { name: "Join" }).click();
  await guest.page.getByLabel("Choose file").setInputFiles(file);
  const { playing, gap } = await import("./helpers");
  await Promise.all([playing(owner.page), playing(guest.page)]);
  await expect.poll(() => gap(owner.page, guest.page), { timeout: 15_000 }).toBeLessThan(0.15);
});

test("a guest can make their seat permanent", async ({ browser }) => {
  const { guest, base } = await pair(browser);
  const email = `e2e-${crypto.randomUUID()}@example.com`;
  await guest.page.goto(`${base}/us`);
  await guest.page.getByLabel("Email").fill(email);
  await guest.page.getByLabel("Password").fill("test-only-pass");
  await guest.page.getByRole("button", { name: "Keep my seat" }).click();
  await expect(guest.page.getByText("Saved. You can now sign in from any device.")).toBeVisible();
  await guest.ctx.clearCookies();
  await guest.page.goto("/signin");
  await guest.page.getByLabel("Email").fill(email);
  await guest.page.getByLabel("Password").fill("test-only-pass");
  await guest.page.getByRole("button", { name: "Sign in" }).click();
  await guest.page.waitForURL(new RegExp(base));
});
