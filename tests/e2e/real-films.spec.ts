import { expect, test } from "@playwright/test";
import { gap, pair, startReel } from "./helpers";

// Streams from the Internet Archive and Mux, so it needs real internet. Skip with SKIP_REMOTE=1.
test.skip(!!process.env.SKIP_REMOTE, "remote films skipped");
for (const [name, id] of [["Charade (MP4, Internet Archive)", "a0000000-0000-4000-8000-000000000001"], ["Big Buck Bunny (adaptive HLS, Mux)", "a0000000-0000-4000-8000-000000000009"]]) {
  test(`${name} plays in sync`, async ({ browser }) => {
    // Charade's index alone is 5.4 MB, and the Archive can be slow: allow for its speed, not ours.
    test.setTimeout(150_000);
    const { owner, guest, base } = await pair(browser);
    await startReel(owner, guest, base, id, 80_000);
    await expect.poll(() => gap(owner.page, guest.page), { timeout: 20_000 }).toBeLessThan(0.15);
  });
}
