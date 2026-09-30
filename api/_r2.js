'use strict';

/**
 * Presigned URLs for Cloudflare R2, signed with AWS SigV4 by hand.
 *
 * There is no SDK here on purpose. The official S3 client is a few megabytes
 * of dependency for one signature, and a Vercel function has a 250 MB bundle
 * budget shared with everything else. The algorithm is about sixty lines.
 *
 * Why presigned URLs at all: a Vercel function caps request and response
 * bodies at 4.5 MB, so file bytes can never pass through this app. The
 * browser talks to R2 directly, with a URL that is only valid for minutes and
 * only for the one object it names. The bytes are already ciphertext by then;
 * see assets/vault.js.
 *
 * Env:
 *   R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET
 */

const crypto = require('crypto');

const ALGO = 'AWS4-HMAC-SHA256';
const REGION = 'auto';   // R2 has one region and expects this literal
const SERVICE = 's3';

const sha256hex = (x) => crypto.createHash('sha256').update(x).digest('hex');
const hmac = (key, x) => crypto.createHmac('sha256', key).update(x).digest();

/** RFC 3986. encodeURIComponent leaves !'()* alone and S3 does not. */
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const encPath = (s) => String(s).split('/').map(enc).join('/');

function config() {
  const { R2_ACCOUNT_ID: account, R2_ACCESS_KEY_ID: keyId, R2_SECRET_ACCESS_KEY: secret, R2_BUCKET: bucket } = process.env;
  if (!account || !keyId || !secret || !bucket) return null;
  return { account, keyId, secret, bucket, host: `${account}.r2.cloudflarestorage.com` };
}

const configured = () => !!config();

/** The storage origin the browser is allowed to talk to, for the CSP header. */
function origin() {
  const c = config();
  return c ? `https://${c.host}` : '';
}

function signingKey(secret, date, region = REGION) {
  let k = Buffer.from(`AWS4${secret}`, 'utf8');
  for (const part of [date, region, SERVICE, 'aws4_request']) k = hmac(k, part);
  return k;
}

/**
 * A URL that authorises exactly one method on exactly one object, until it
 * expires. Nothing else: not the bucket, not a listing, not a neighbouring key.
 *
 * @param {'GET'|'PUT'|'HEAD'|'DELETE'} method
 * @param {string} key      object key inside the bucket
 * @param {number} expires  seconds, capped at an hour
 * @param {object} [query]  extra query parameters to sign in (see download())
 */
function presign(method, key, expires = 300, query = {}) {
  const c = config();
  if (!c) throw new Error('R2 is not configured.');
  return sigv4({
    method,
    host: c.host,
    path: `/${encPath(c.bucket)}/${encPath(key)}`,
    keyId: c.keyId,
    secret: c.secret,
    region: REGION,
    amzDate: new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, ''),
    expires: Math.min(Math.max(Math.trunc(expires), 1), 3600),
    query,
    payload: 'UNSIGNED-PAYLOAD',
  });
}

/**
 * The algorithm itself, with every input passed in so it can be checked
 * against AWS's published test vector rather than only against R2 saying yes.
 */
function sigv4({ method, host, path, keyId, secret, region, amzDate, expires, query = {}, payload }) {
  const date = amzDate.slice(0, 8);
  const scope = `${date}/${region}/${SERVICE}/aws4_request`;

  const params = {
    ...query,
    'X-Amz-Algorithm': ALGO,
    'X-Amz-Credential': `${keyId}/${scope}`,
    'X-Amz-Date': amzDate,
    'X-Amz-Expires': String(expires),
    'X-Amz-SignedHeaders': 'host',
  };
  const canonicalQuery = Object.keys(params).sort()
    .map((k) => `${enc(k)}=${enc(params[k])}`).join('&');

  const canonicalRequest = [method, path, canonicalQuery, `host:${host}\n`, 'host', payload].join('\n');
  const stringToSign = [ALGO, amzDate, scope, sha256hex(canonicalRequest)].join('\n');
  const signature = crypto.createHmac('sha256', signingKey(secret, date, region)).update(stringToSign).digest('hex');

  return `https://${host}${path}?${canonicalQuery}&X-Amz-Signature=${signature}`;
}

/** Where the browser PUTs the ciphertext. */
const uploadUrl = (key, expires = 600) => presign('PUT', key, expires);

/**
 * Where the browser GETs the ciphertext. The filename is forced to something
 * meaningless: the real one is inside the encrypted blob, and R2 has no
 * business knowing it.
 */
const downloadUrl = (key, expires = 300) => presign('GET', key, expires, {
  'response-content-type': 'application/octet-stream',
  'response-content-disposition': 'attachment; filename="blob.bin"',
});

/** How big is the object R2 actually received? Never trust the client's word. */
async function head(key) {
  const r = await fetch(presign('HEAD', key, 60), { method: 'HEAD' });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`R2 HEAD ${r.status}`);
  return { size: Number(r.headers.get('content-length') || 0) };
}

async function remove(key) {
  const r = await fetch(presign('DELETE', key, 60), { method: 'DELETE' });
  if (!r.ok && r.status !== 404) throw new Error(`R2 DELETE ${r.status}`);
  return true;
}

module.exports = { presign, uploadUrl, downloadUrl, head, remove, configured, origin, sigv4 };
