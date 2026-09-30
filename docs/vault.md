# /vault setup

An end-to-end encrypted file drop for two people. The server stores ciphertext,
a byte count, an owner and a timestamp. It never sees a key, a file name or a
byte of plaintext.

## How the pieces fit

```
browser                          raghavjha.com            Cloudflare R2
  |                                   |                        |
  |-- encrypt with CK (AES-GCM) ----->|                        |
  |-- POST sign-upload {size} ------->|                        |
  |<-- presigned PUT url, 10 min -----|                        |
  |------------- PUT ciphertext ------|----------------------->|
  |-- POST commit {wrapped CK, enc name} ->|  HEAD: how big is it really?
  |                                   |----------------------->|
  |                                   |  record created only now
```

Two independent things guard a file: an account here, and a key your browser
holds. The server can hand out a URL to the bytes but cannot read them. Someone
who steals a key still needs to sign in to reach the bytes at all.

## 1. Cloudflare R2

Create a bucket (any name, `vault` is fine). Free tier is 10 GB of storage,
1M writes and 10M reads a month, and no egress charges. You do not need the
Workers paid plan: this uses the S3 API directly, not a Worker binding.

**CORS is required.** The browser PUTs straight to R2 from raghavjha.com, so
without this the upload is blocked before it starts. In the bucket's Settings,
under CORS policy, paste:

```json
[
  {
    "AllowedOrigins": ["https://raghavjha.com"],
    "AllowedMethods": ["GET", "PUT", "HEAD"],
    "AllowedHeaders": ["*"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

Add an **object lifecycle rule** to delete objects after 30 days, matching
`VAULT_TTL_DAYS`. The app expires its own records on that schedule; the rule is
what stops orphaned blobs accumulating if a record disappears first.

Then create an **R2 API token** with Object Read & Write, scoped to that one
bucket. It gives you an access key id and a secret.

## 2. Accounts

Run this once per person. It never stores the password, only a scrypt hash:

```
node scripts/vault-user.js raghav
node scripts/vault-user.js <colleague>
```

Join the two output lines with a comma for `VAULT_USERS`.

Removing someone from `VAULT_USERS` cuts off their live session immediately,
because the session cookie is re-checked against the list on every request.

## 3. Vercel environment variables

| Variable | Value |
| --- | --- |
| `R2_ACCOUNT_ID` | from the R2 dashboard URL |
| `R2_ACCESS_KEY_ID` | from the API token |
| `R2_SECRET_ACCESS_KEY` | from the API token |
| `R2_BUCKET` | your bucket name |
| `VAULT_USERS` | `raghav:salt:hash,colleague:salt:hash` |
| `VAULT_SECRET` | `openssl rand -hex 32` |
| `VAULT_MAX_MB` | optional, default 100 |
| `VAULT_TTL_DAYS` | optional, default 30 |

## 4. First run

Open `/vault`, sign in, choose **Create a new vault key**. Save it in your
password manager and send it to your colleague over something you trust, for
example Signal, not email. They sign in with their own password and paste the
same vault key.

The key lives in that browser's localStorage. On a new device you paste it
again. Nobody can reset it, including you: that is what makes the server
unable to read your files.

## What this does not protect against

Worth being honest about, because a security design you cannot describe the
limits of is not one you should trust.

- **A malicious or compromised server.** The app could serve modified
  JavaScript that leaks your key the next time you load the page. This is the
  unavoidable weakness of browser-delivered crypto. It protects stored data
  and a leaked database, not a live attacker holding the deploy key.
- **Whoever you send the vault key to.** The crypto is only as good as the
  channel you use to share it once.
- **A compromised browser.** The key is in localStorage, readable by anything
  that achieves script execution on this origin. The strict CSP on `/vault` is
  what makes that hard.
- **Traffic analysis.** File sizes, upload times and who uploaded are all
  visible to the server, and that is often more informative than people expect.

## Size ceiling

Files are encrypted in one pass in memory, so a browser tab needs roughly twice
the file size in RAM. 100 MB is comfortable. Going much past that needs chunked
encryption and a multipart upload, which is a bigger change.
