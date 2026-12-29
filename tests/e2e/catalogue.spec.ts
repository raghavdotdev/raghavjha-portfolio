import { expect, test } from "@playwright/test";
import { pair } from "./helpers";

test("search, filters and honest labels", async ({ browser }) => {
  const { owner, base } = await pair(browser);
  const p = owner.page;
  await p.goto(`${base}/browse`);
  await p.getByRole("button", { name: "Bollywood" }).click();
  await expect(p.getByRole("heading", { name: "Lang hi page 1" })).toBeVisible();
  await p.getByRole("button", { name: "Regional Indian" }).click();
  await expect(p.getByRole("heading", { name: /Lang ta\|te\|ml/ })).toBeVisible();
  await p.getByLabel("Genre").selectOption("Drama");
  await expect(p.getByRole("heading", { name: "Genre 18" })).toBeVisible();
  await p.getByRole("button", { name: "Show more" }).click();
  await expect(p.getByRole("heading", { name: /page 2/ })).toBeVisible();
  const box = p.getByRole("combobox", { name: "Search films and series" });
  await box.fill("charade");
  await expect(p.getByRole("option", { name: /Charade.*Ready to play/ })).toBeVisible();
  await box.press("Enter");
  await expect(p.getByText("2020, catalogue only")).toBeVisible();
  await p.getByRole("link", { name: /Match for charade/ }).click();
  await expect(p.getByRole("heading", { name: "Catalogue only" })).toBeVisible();
  await expect(p.getByText("You could both use StreamCo.")).toBeVisible();
  await expect(p.locator("iframe")).toHaveCount(0);
  await expect(p.getByRole("button", { name: "Play", exact: true })).toHaveCount(0);
});
