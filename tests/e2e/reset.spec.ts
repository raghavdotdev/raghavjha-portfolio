import { expect, test } from "@playwright/test";
import { pair } from "./helpers";

// Email links must land on an allowed redirect address, so this one needs the app on port 3000.
const APP = "http://localhost:3000", MAIL = "http://127.0.0.1:54324";
test("a forgotten password can be replaced from the emailed link", async ({ browser, request }) => {
  test.skip(!(await request.get(APP).then((r) => r.ok(), () => false)), "start the app on port 3000 to run this");
  const { guest, base } = await pair(browser);
  const email = `e2e-${crypto.randomUUID()}@example.com`;
  await guest.page.goto(`${base}/us`);
  await guest.page.getByLabel("Email").fill(email);
  await guest.page.getByLabel("Password").fill("test-only-pass");
  await guest.page.getByRole("button", { name: "Keep my seat" }).click();
  await expect(guest.page.getByText("Saved. You can now sign in from any device.")).toBeVisible();

  const page = await (await browser.newContext({ baseURL: APP })).newPage();
  await page.goto("/signin");
  await page.getByRole("button", { name: "Forgot password" }).click();
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText(/reset link is on its way/)).toBeVisible();
  let id = "";
  await expect.poll(async () => { const r = await (await request.get(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:${email}`)}`)).json(); id = r.messages?.[0]?.ID ?? ""; return id; }).not.toBe("");
  const link = (await (await request.get(`${MAIL}/api/v1/message/${id}`)).json()).Text.match(/https?:\/\/\S+verify\S+/)![0].replace(/[)\]]+$/, "");
  await page.goto(link);
  await page.waitForURL(/\/reset/);
  await page.getByLabel("New password").fill("another-test-pass");
  await page.getByRole("button", { name: "Save password" }).click();
  await page.waitForURL(new RegExp(base));
  await page.context().clearCookies();
  await page.goto("/signin");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("another-test-pass");
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(new RegExp(base));
});
