'use strict';

/**
 * /vault - end-to-end encrypted file drop for two people.
 *
 * What this server can see: ciphertext length, who uploaded it, and when.
 * That is the whole list. File contents, file names and MIME types are
 * encrypted in the browser before anything leaves it, and the keys are never
 * sent here. If this database leaked tomorrow it would spill some byte counts.
 *
 * How the keys work (assets/vault.js does this half):
 *   - A vault key VK is generated in the browser once and held by both people.
 *     It never touches the network. It wraps everything else.
 *   - Each file gets its own random content key CK. The file is encrypted with
 *     CK; CK is then wrapped with VK and the wrapped copy is stored here. So
 *     anyone holding VK can open any file, and a single file can still be
 *     handed to an outsider by giving them CK alone in a link fragment.
 *   - File names are encrypted with VK, which is why this page can list sizes
 *     and dates but not names until your browser decrypts them.
 *
 * Login is separate from all of that and still required. Holding a key is not
 * authorisation: you need an account here to get a URL to the bytes at all.
 *
 * Env:
 *   VAULT_USERS    required - "name:salt:hash,name:salt:hash" (scripts/vault-user.js makes one)
 *   VAULT_SECRET   required - signs the session cookie
 *   R2_*           required - see _r2.js
 *   VAULT_MAX_MB   optional - per-file ceiling, default 100
 *   VAULT_TTL_DAYS optional - files expire after this, default 30
 */

const crypto = require('crypto');
const store = require('./_store');
const r2 = require('./_r2');

const COOKIE = 'vault_session';
const COOKIE_HOURS = 12;
const FAIL_LIMIT = 8;
const LOG_KEEP = 200;

const maxBytes = () => (Number(process.env.VAULT_MAX_MB) || 100) * 1024 * 1024;
const ttlDays = () => Number(process.env.VAULT_TTL_DAYS) || 30;

// ------------------------------------------------------------ users

/** Parse VAULT_USERS once per cold start. Never logs or returns the hashes. */
function users() {
  const out = new Map();
  for (const entry of String(process.env.VAULT_USERS || '').split(',')) {
    const [name, salt, hash] = entry.trim().split(':');
    if (name && salt && hash) out.set(name.toLowerCase(), { name, salt, hash });
  }
  return out;
}

function verifyPassword(user, given) {
  const want = Buffer.from(user.hash, 'hex');
  const got = crypto.scryptSync(String(given || ''), user.salt, want.length || 32);
  return want.length === got.length && crypto.timingSafeEqual(want, got);
}

// ------------------------------------------------------------ session

const sign = (v) => crypto.createHmac('sha256', process.env.VAULT_SECRET).update(v).digest('base64url');

function setCookie(name) {
  const exp = Date.now() + COOKIE_HOURS * 3600e3;
  const v = `${Buffer.from(name).toString('base64url')}.${exp}`;
  return `${COOKIE}=${v}.${sign(v)}; Path=/; Max-Age=${COOKIE_HOURS * 3600}; HttpOnly; Secure; SameSite=Strict`;
}

/** @returns {string|null} the logged-in user's name */
function session(req) {
  const raw = String(req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`));
  if (!raw) return null;
  const parts = raw.slice(COOKIE.length + 1).split('.');
  if (parts.length !== 3) return null;
  const [who, exp, sig] = parts;
  if (Number(exp) < Date.now()) return null;
  const want = Buffer.from(sign(`${who}.${exp}`));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
  const name = Buffer.from(who, 'base64url').toString();
  return users().has(name.toLowerCase()) ? name : null;   // removing a user kills their live sessions
}

const clientIp = (req) => String(req.headers['x-forwarded-for'] || req.headers['x-real-ip'] || 'unknown').split(',')[0].trim();

// ------------------------------------------------------------ records

const objectKey = (id) => `vault/${id}`;

async function putRecord(rec) {
  await store.command(['SET', `vault:file:${rec.id}`, JSON.stringify(rec), 'EX', ttlDays() * 86400]);
  await store.command(['ZADD', 'vault:index', String(Date.parse(rec.created)), rec.id]);
}

async function getRecord(id) {
  if (!/^[a-f0-9]{24}$/.test(String(id || ''))) return null;
  const raw = await store.command(['GET', `vault:file:${id}`]);
  return raw ? JSON.parse(raw) : null;
}

/** Newest first. Drops index entries whose record has expired out from under it. */
async function listRecords(limit = 100) {
  const ids = await store.command(['ZREVRANGE', 'vault:index', '0', String(limit - 1)]);
  const out = [];
  const stale = [];
  for (const id of Array.isArray(ids) ? ids : []) {
    const rec = await getRecord(id);
    if (rec) out.push(rec); else stale.push(id);
  }
  if (stale.length) await store.command(['ZREM', 'vault:index', ...stale]);
  return out;
}

async function log(who, what, id) {
  await store.command(['LPUSH', 'vault:log', JSON.stringify({ at: new Date().toISOString(), who, what, id })]);
  await store.command(['LTRIM', 'vault:log', '0', String(LOG_KEEP - 1)]);
}

// ------------------------------------------------------------ html

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g,
  (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function page(title, body, withScript) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>${esc(title)}</title>
<link rel="stylesheet" href="/assets/tailor.css">
<link rel="stylesheet" href="/assets/vault.css">
</head>
<body>
<main>
${body}
</main>
${withScript ? '<script src="/assets/vault.js" defer></script>\n' : ''}</body>
</html>
`;
}

const loginPage = (error = '') => page('Vault', `  <h1>Vault</h1>
  <p class="sub">Encrypted file drop. Private.</p>
${error ? `  <p class="error" role="alert">${esc(error)}</p>\n` : ''}  <form method="post" action="/vault">
    <input type="hidden" name="action" value="login">
    <label for="who">Name</label>
    <input id="who" name="who" autocomplete="username" required autofocus>
    <label for="password">Password</label>
    <input id="password" name="password" type="password" required autocomplete="current-password">
    <button type="submit">Open</button>
  </form>`, false);

const fmtSize = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const fmtDate = (iso) => new Date(iso).toLocaleString('en-CA', { timeZone: 'America/Toronto', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

/**
 * Every row is deliberately anonymous in the HTML. The name lives in
 * data-meta as ciphertext and only becomes readable once the browser applies
 * the vault key, which is the point of the whole exercise.
 */
function row(rec, me) {
  const left = Math.max(0, Math.ceil((Date.parse(rec.created) + ttlDays() * 86400e3 - Date.now()) / 86400e3));
  return `      <li class="file" data-id="${esc(rec.id)}" data-meta="${esc(rec.meta)}" data-wrapped="${esc(rec.wrapped)}">
        <div class="head">
          <span class="name" data-role="name">Encrypted</span>
          <span class="size">${esc(fmtSize(rec.size))}</span>
        </div>
        <div class="meta">${esc(rec.owner)} · ${esc(fmtDate(rec.created))} · expires in ${left}d</div>
        <div class="acts">
          <button type="button" data-act="get">Download</button>
          <button type="button" data-act="link" class="ghost">Copy one-file link</button>
${rec.owner === me ? '          <button type="button" data-act="del" class="ghost danger">Delete</button>\n' : ''}        </div>
      </li>`;
}

function vaultPage(me, records) {
  const list = records.length
    ? `    <ul class="files">\n${records.map((r) => row(r, me)).join('\n')}\n    </ul>`
    : '    <p class="empty">Nothing here yet.</p>';

  return page('Vault', `  <h1>Vault</h1>
  <p class="sub">Signed in as ${esc(me)} · files are encrypted in your browser and expire after ${ttlDays()} days</p>

  <section id="keybar" class="keybar" hidden>
    <div data-when="locked">
      <h2>Vault key</h2>
      <p class="fine">This key decrypts everything here. It is never sent to the server, so nobody can reset it for you.</p>
      <label for="vk">Paste your vault key</label>
      <input id="vk" autocomplete="off" spellcheck="false" placeholder="vk_...">
      <button type="button" data-act="unlock">Unlock</button>
      <button type="button" data-act="create" class="ghost">Create a new vault key</button>
    </div>
    <div data-when="fresh" hidden>
      <h2>Save this key now</h2>
      <p class="fine">Put it in your password manager and send it to your colleague over something you trust. It is shown once. Lose it and the files are unrecoverable, by design.</p>
      <output id="newkey" class="key"></output>
      <button type="button" data-act="copy">Copy</button>
      <button type="button" data-act="saved" class="ghost">I've saved it</button>
    </div>
  </section>

  <section id="dropzone" hidden>
    <h2>Add a file</h2>
    <input type="file" id="picker" multiple>
    <p class="fine">Up to ${Number(process.env.VAULT_MAX_MB) || 100} MB each. Encrypted here in the browser, then uploaded straight to storage.</p>
    <ul class="queue" id="queue"></ul>
  </section>

  <section>
    <h2>Files <span class="n">${records.length}</span></h2>
${list}
  </section>

  <p class="status" id="status" role="status"></p>
  <form method="post" action="/vault" class="logout"><input type="hidden" name="action" value="logout"><button type="submit" class="link">Sign out</button></form>`, true);
}

// ------------------------------------------------------------ responses

/**
 * This route sets its own CSP because the one origin the page must reach -
 * the storage bucket - lives in an environment variable, and vercel.json is
 * static. Two CSP headers intersect, so /vault is excluded from the global
 * rule there rather than fighting it.
 */
function csp() {
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "font-src 'self'",
    `connect-src 'self' ${r2.origin()}`.trim(),
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    'upgrade-insecure-requests',
  ].join('; ');
}

function html(res, status, body, cookie) {
  if (cookie) res.setHeader('Set-Cookie', cookie);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Content-Security-Policy', csp());
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).send(body);
}

function json(res, status, body) {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.status(status).send(JSON.stringify(body));
}

function redirect(res, cookie) {
  if (cookie) res.setHeader('Set-Cookie', cookie);
  res.setHeader('Location', '/vault');
  res.setHeader('Cache-Control', 'no-store');
  res.status(303).send('');
}

// ------------------------------------------------------------ handler

module.exports = async (req, res) => {
  if (!process.env.VAULT_SECRET || !users().size) return html(res, 500, loginPage('VAULT_SECRET and VAULT_USERS are not set in Vercel.'));
  if (!r2.configured()) return html(res, 500, loginPage('Storage (R2) is not connected.'));
  if (!store.configured()) return html(res, 500, loginPage('Storage (Upstash) is not connected.'));

  let body = req.body || {};
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch { body = Object.fromEntries(new URLSearchParams(body)); }
  }
  const action = String(body.action || '');
  const wantsJson = /application\/json/.test(String(req.headers['content-type'] || ''));

  // ---------------------------------------------------------- login
  if (req.method === 'POST' && action === 'login') {
    const failKey = `vault:fail:${crypto.createHash('sha256').update(clientIp(req)).digest('hex').slice(0, 16)}`;
    const fails = Number(await store.command(['GET', failKey])) || 0;
    if (fails >= FAIL_LIMIT) return html(res, 429, loginPage('Too many attempts. Try again in an hour.'));

    const user = users().get(String(body.who || '').trim().toLowerCase());
    // Hash even when the user does not exist, so timing does not reveal which names are real.
    const ok = user ? verifyPassword(user, body.password)
      : (crypto.scryptSync(String(body.password || ''), 'decoy', 32), false);
    if (!ok) {
      const n = Number(await store.command(['INCR', failKey]));
      if (n === 1) await store.command(['EXPIRE', failKey, 3600]);
      return html(res, 401, loginPage('Wrong name or password.'));
    }
    await store.command(['DEL', failKey]);
    await log(user.name, 'signed in', '');
    return redirect(res, setCookie(user.name));
  }

  const me = session(req);
  if (!me) {
    if (wantsJson) return json(res, 401, { error: 'not signed in' });
    return html(res, req.method === 'GET' ? 200 : 401, loginPage());
  }

  if (req.method === 'POST' && action === 'logout') {
    return redirect(res, `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`);
  }

  // ---------------------------------------------------------- upload
  // Hand back a URL that can write one object, once, for ten minutes. The
  // record is not created yet: it appears only after commit verifies the size.
  if (req.method === 'POST' && action === 'sign-upload') {
    const size = Number(body.size) || 0;
    if (size <= 0 || size > maxBytes()) return json(res, 413, { error: `Files are capped at ${Number(process.env.VAULT_MAX_MB) || 100} MB.` });
    const id = crypto.randomBytes(12).toString('hex');
    return json(res, 200, { id, url: r2.uploadUrl(objectKey(id), 600) });
  }

  if (req.method === 'POST' && action === 'commit') {
    const id = String(body.id || '');
    if (!/^[a-f0-9]{24}$/.test(id)) return json(res, 400, { error: 'bad id' });
    if (await getRecord(id)) return json(res, 409, { error: 'already committed' });

    // The client says how big it is; R2 says how big it really is. Believe R2.
    const actual = await r2.head(objectKey(id));
    if (!actual) return json(res, 404, { error: 'nothing was uploaded' });
    if (actual.size > maxBytes()) {
      await r2.remove(objectKey(id));
      return json(res, 413, { error: 'that file is over the size cap' });
    }

    const meta = String(body.meta || '');
    const wrapped = String(body.wrapped || '');
    if (!meta || !wrapped || meta.length > 4096 || wrapped.length > 512) return json(res, 400, { error: 'bad metadata' });

    const rec = { id, owner: me, size: actual.size, created: new Date().toISOString(), meta, wrapped };
    await putRecord(rec);
    await log(me, 'uploaded', id);
    return json(res, 200, { ok: true, id, size: actual.size, created: rec.created, owner: me });
  }

  // ---------------------------------------------------------- download
  if (req.method === 'POST' && action === 'sign-download') {
    const rec = await getRecord(body.id);
    if (!rec) return json(res, 404, { error: 'gone or expired' });
    await log(me, 'downloaded', rec.id);
    return json(res, 200, { url: r2.downloadUrl(objectKey(rec.id), 300), meta: rec.meta, wrapped: rec.wrapped });
  }

  // ---------------------------------------------------------- delete
  if (req.method === 'POST' && action === 'delete') {
    const rec = await getRecord(body.id);
    if (!rec) return json(res, 404, { error: 'gone already' });
    if (rec.owner !== me) return json(res, 403, { error: 'only the uploader can delete it' });
    await r2.remove(objectKey(rec.id));
    await store.command(['DEL', `vault:file:${rec.id}`]);
    await store.command(['ZREM', 'vault:index', rec.id]);
    await log(me, 'deleted', rec.id);
    return json(res, 200, { ok: true });
  }

  if (req.method !== 'GET') return json(res, 400, { error: 'unknown action' });

  return html(res, 200, vaultPage(me, await listRecords()));
};

module.exports.internals = { users, verifyPassword, session, setCookie, objectKey };
