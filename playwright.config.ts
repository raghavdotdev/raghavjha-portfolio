import { defineConfig } from "@playwright/test";
const PORT = 3100, TMDB = 3199;
export default defineConfig({
  testDir: "tests/e2e", fullyParallel: true, workers: 4, timeout: 75_000, expect: { timeout: 12_000 }, reporter: [["list"]], retries: 0,
  use: {
    baseURL: `http://localhost:${PORT}`,
    // Real Chrome: the bundled Chromium has no H.264. Autoplay rules are left on, as on a real phone.
    channel: "chrome", actionTimeout: 12_000, screenshot: "only-on-failure",
    launchOptions: { args: ["--disable-renderer-backgrounding", "--disable-background-timer-throttling"] },
  },
  webServer: [
    { command: `node tests/fixtures/tmdb-server.mjs ${TMDB}`, port: TMDB },
    { command: `npx next start -p ${PORT}`, port: PORT, env: { TMDB_BASE_URL: `http://localhost:${TMDB}/3`, TMDB_READ_TOKEN: "test-token", NEXT_PUBLIC_SITE_URL: `http://localhost:${PORT}` } },
  ],
});
