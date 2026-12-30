# Putting Afterhours online

Steps 1 to 3 give you a working cinema with the built-in library. Steps 4 to 6 are optional.

## 1. Supabase: accounts, database, sync

1. Create a project at supabase.com. Both of you will talk to it, so pick a region between you, such as Europe or the Middle East if offered, or one near whoever has the weaker connection.
2. Connect this folder. The project ref is in the dashboard address.

   ```bash
   npx supabase login
   ```

   ```bash
   npx supabase link --project-ref YOUR_REF
   ```

3. Create the tables and the library:

   ```bash
   npx supabase db push
   ```

4. In **Authentication → Sign In / Providers**, turn on **Allow anonymous sign-ins**. Without it, invitation links fail. Leave **Confirm email** on, and set the minimum password length to 8.
5. In **Authentication → URL Configuration**, set the Site URL to your web address and add `https://YOUR-ADDRESS/**` to the redirect list. Do this once you have the address from step 2.
6. Decide who may open rooms. By default anyone who finds the site can create an account and a room of their own (never enter yours). To limit it, run this in the SQL editor, with emails in lowercase:

   ```sql
   insert into owner_allowlist (email) values ('you@example.com');
   ```

**Email.** Supabase's built-in email is for testing: it sends very few messages an hour, and may only send to members of your Supabase team. Your own sign-up works because you are one. Your partner needs no email unless they choose to add one to their seat. For that, set up custom SMTP under **Authentication → Emails**.

Do not run `supabase config push`: `supabase/config.jsonc` holds settings for local testing.

## 2. Vercel: the web app

1. Put this folder in a **private** GitHub repository and import it at vercel.com/new. Next.js is detected; no build settings are needed.
2. Add these environment variables for Production:

   | Name | Value |
   | --- | --- |
   | `NEXT_PUBLIC_SUPABASE_URL` | Supabase → Project Settings → API |
   | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Same page, the publishable key |
   | `NEXT_PUBLIC_SITE_URL` | `https://YOUR-ADDRESS`, no slash at the end |
   | `TMDB_READ_TOKEN` | See step 3 |

   Never add `SUPABASE_SECRET_KEY` to Vercel. The web app does not use it.
3. Deploy. If you change a `NEXT_PUBLIC_` value later, deploy again: they are fixed at build time.
4. In **Settings → Functions**, choose a region close to your Supabase region.
5. Return to step 1.5 and enter the final address.

To manage film links from the site, add yourself to `public.admins`: see [the source manager](STREAMING_SOURCES.md#the-source-manager-administrators-only).

## 3. TMDB: browsing and search

Create a free account at themoviedb.org, then **Settings → API → API Read Access Token**. Put it in `TMDB_READ_TOKEN`. The free API is for non-commercial use and requires the credit line shown on the Browse page.

## 4. Storage: your own films

Cloudflare R2 fits best because it does not charge for downloads.

1. Create a bucket called `media`. Keep public access off.
2. Create an R2 API token with **Object Read & Write** on that bucket only.
3. Add this CORS policy to the bucket:

   ```json
   [{
     "AllowedOrigins": ["https://YOUR-ADDRESS"],
     "AllowedMethods": ["GET", "HEAD", "PUT"],
     "AllowedHeaders": ["*"],
     "ExposeHeaders": ["Content-Length", "Content-Range", "ETag"],
     "MaxAgeSeconds": 3600
   }]
   ```

4. Add to Vercel and deploy again: `S3_ENDPOINT` (`https://ACCOUNT_ID.r2.cloudflarestorage.com`), `S3_REGION` (`auto`), `S3_BUCKET` (`media`), `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`.

One upload can be up to 5 GB. Supabase Storage also works, but its free plan accepts files of at most 50 MB, too small for most films.

## 5. The converter

Conversion is too heavy for Vercel. Run it on a computer you own, only when there is something to convert. Make a file called `.env.worker` (Git ignores it) with `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SECRET_KEY` and the five `S3_` values, without quotation marks. Then, with FFmpeg installed:

```bash
node --env-file=.env.worker media/worker.mjs --once
```

Leave off `--once` to keep it waiting for new uploads. Or use Docker, on a computer or small server:

```bash
docker build -t afterhours-worker media
```

```bash
docker run --rm --env-file .env.worker afterhours-worker
```

The secret key bypasses every access rule. Keep it only on that machine.

## 6. Voice between countries

Voice goes directly between you when it can. Many mobile networks prevent that, and the call then needs a relay (TURN). For US to India on mobile data, expect to need one.

In Cloudflare, open **Realtime → TURN**, create a key, and set `CLOUDFLARE_TURN_KEY_ID` and `CLOUDFLARE_TURN_API_TOKEN` in Vercel. Any other TURN server works through `TURN_URLS`, `TURN_USERNAME` and `TURN_CREDENTIAL`.

## Check it before the first night

1. Open the site, create your account, confirm the email, and open a room.
2. Open the invitation link on a phone, on **mobile data, not Wi-Fi**. Enter a name.
3. Play "Sync Reel" on both. The numbers should match. Pause from each side.
4. Turn on airplane mode for ten seconds, then off. The phone should catch up by itself.
5. Start a call. If it never connects, set up step 6.

## Limits and costs

Checked in December 2026. Prices change, so confirm on the linked pages.

| Service | Free plan | What it means here |
| --- | --- | --- |
| [Supabase](https://supabase.com/pricing) | 500 MB database, 1 GB files, 5 GB downloads plus 5 GB cached, [2 million realtime messages](https://supabase.com/docs/guides/realtime/limits) | Plenty for two. **Projects pause after a week without use**; resume from the dashboard. |
| [Vercel Hobby](https://vercel.com/docs/plans/hobby) | 100 GB transfer | Films do not pass through Vercel, except the 22 MB Sync Reel. Exceeding the limit pauses the site instead of billing you. |
| [Cloudflare R2](https://developers.cloudflare.com/r2/pricing/) | 10 GB stored, free downloads | One two-hour film takes about 6 GB in all five qualities. The original is deleted once converted. Extra storage is $0.015 per GB a month, so 100 GB is about $1.35. |
| Cloudflare TURN | Check the current allowance | Used only when a direct call fails. Voice uses little; video uses much more. |
| Internet Archive, Mux samples | Free | No promise of speed or availability |

**Her data.** At 360p a converted two-hour film is about 400 MB, so 2 GB is roughly four films with room for voice. Watching a shared copy you both have uses almost none. The in-app counter is per device and can be lower than the carrier's figure: MP4 use is estimated, and trailers and some images are not counted.

## If something goes wrong

| Symptom | Likely cause |
| --- | --- |
| "We could not set up your seat" | Anonymous sign-ins are off (step 1.4) |
| Email links open the wrong site or fail | Site URL or redirect list (step 1.5) |
| Nothing loads after a quiet week | The Supabase project paused; resume it |
| "The upload was interrupted" | Bucket CORS (step 4.3) |
| A film stays on "Being converted" | The converter is not running (step 5) |
| Calls ring but never connect | No TURN relay (step 6) |
| Quality never goes above 360p | Low-data mode is on, in the player settings |
