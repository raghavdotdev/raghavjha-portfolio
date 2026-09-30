'use strict';

/**
 * The encrypting half of /vault. Everything secret happens in this file, in
 * the browser. The server sees ciphertext and byte counts.
 *
 * Keys
 *   VK  vault key, 256-bit, generated here, kept in localStorage, shared
 *       between the two people out of band. Wraps content keys and encrypts
 *       file names.
 *   CK  content key, 256-bit, fresh per file. Encrypts the bytes. Stored only
 *       in its VK-wrapped form, so the server cannot unwrap it.
 *
 * Cipher is AES-GCM throughout, 96-bit IV, random per operation, prepended to
 * the ciphertext. GCM authenticates as well as encrypts, so a modified blob
 * fails to decrypt rather than decrypting to garbage.
 */

(() => {
  const LS_KEY = 'vault.vk';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const status = (msg) => { const el = $('#status'); if (el) el.textContent = msg; };

  // -------------------------------------------------------- encoding
  const b64 = (buf) => {
    const bytes = new Uint8Array(buf);
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return btoa(s);
  };
  const unb64 = (s) => {
    const bin = atob(String(s).replace(/-/g, '+').replace(/_/g, '/'));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  };
  const b64url = (buf) => b64(buf).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

  // -------------------------------------------------------- crypto
  const newKey = () => crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const importKey = (raw) => crypto.subtle.importKey('raw', raw, 'AES-GCM', true, ['encrypt', 'decrypt']);

  /** iv || ciphertext, so one blob carries everything decrypt needs. */
  async function seal(key, bytes) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, bytes);
    const out = new Uint8Array(iv.length + ct.byteLength);
    out.set(iv, 0);
    out.set(new Uint8Array(ct), iv.length);
    return out;
  }

  async function open(key, blob) {
    const bytes = blob instanceof Uint8Array ? blob : new Uint8Array(blob);
    return new Uint8Array(await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: bytes.subarray(0, 12) }, key, bytes.subarray(12)));
  }

  const sealText = async (key, obj) => b64(await seal(key, new TextEncoder().encode(JSON.stringify(obj))));
  const openText = async (key, s) => JSON.parse(new TextDecoder().decode(await open(key, unb64(s))));

  // -------------------------------------------------------- vault key
  let VK = null;

  const fmtKey = async (key) => `vk_${b64url(await crypto.subtle.exportKey('raw', key))}`;
  const parseKey = (s) => importKey(unb64(String(s).trim().replace(/^vk_/, '')));

  async function wrapCK(ck) { return b64(await seal(VK, await crypto.subtle.exportKey('raw', ck))); }
  async function unwrapCK(wrapped) { return importKey(await open(VK, unb64(wrapped))); }

  // -------------------------------------------------------- server
  async function api(action, payload = {}) {
    const r = await fetch('/vault', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...payload }),
    });
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || `server said ${r.status}`);
    return data;
  }

  // -------------------------------------------------------- upload
  async function upload(file) {
    const line = document.createElement('li');
    line.textContent = `${file.name} - encrypting`;
    $('#queue').append(line);

    try {
      if (file.size === 0) throw new Error('empty file');
      const ck = await newKey();
      const sealed = await seal(ck, await file.arrayBuffer());

      line.textContent = `${file.name} - uploading`;
      const { id, url } = await api('sign-upload', { size: sealed.byteLength });

      // Straight to storage. These bytes never pass through raghavjha.com,
      // which is both a 4.5 MB platform limit and the right thing anyway.
      const put = await fetch(url, { method: 'PUT', body: sealed });
      if (!put.ok) throw new Error(`storage said ${put.status}`);

      await api('commit', {
        id,
        meta: await sealText(VK, { name: file.name, type: file.type || 'application/octet-stream' }),
        wrapped: await wrapCK(ck),
      });
      line.textContent = `${file.name} - done`;
      line.className = 'ok';
      return true;
    } catch (e) {
      line.textContent = `${file.name} - failed: ${e.message}`;
      line.className = 'bad';
      return false;
    }
  }

  // -------------------------------------------------------- download
  async function download(id, ckOverride) {
    status('Fetching...');
    const { url, meta, wrapped } = await api('sign-download', { id });
    const ck = ckOverride || await unwrapCK(wrapped);

    const r = await fetch(url);
    if (!r.ok) throw new Error(`storage said ${r.status}`);

    status('Decrypting...');
    const plain = await open(ck, await r.arrayBuffer());
    // Without VK the name is unreadable, so fall back to something neutral.
    let name = id;
    let type = 'application/octet-stream';
    if (VK) { try { ({ name, type } = await openText(VK, meta)); } catch { /* not our vault key */ } }

    const href = URL.createObjectURL(new Blob([plain], { type }));
    const a = document.createElement('a');
    a.href = href;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(href), 10000);
    status(`Saved ${name}`);
  }

  // -------------------------------------------------------- names
  async function revealNames() {
    if (!VK) return;
    for (const li of $$('.file')) {
      try {
        const { name } = await openText(VK, li.dataset.meta);
        $('[data-role="name"]', li).textContent = name;
        li.classList.add('named');
      } catch {
        $('[data-role="name"]', li).textContent = 'Encrypted with a different key';
      }
    }
  }

  // -------------------------------------------------------- ui
  function showLocked(which) {
    const bar = $('#keybar');
    if (!bar) return;
    bar.hidden = false;
    $$('[data-when]', bar).forEach((d) => { d.hidden = d.dataset.when !== which; });
    $('#dropzone').hidden = which !== 'unlocked';
    if (which === 'unlocked') bar.hidden = true;
  }

  async function useKey(key) {
    VK = key;
    localStorage.setItem(LS_KEY, await fmtKey(key));
    showLocked('unlocked');
    await revealNames();
  }

  async function init() {
    if (!window.isSecureContext || !crypto.subtle) {
      status('This page needs a secure context for WebCrypto.');
      return;
    }

    // A one-file link carries its content key in the fragment. Fragments are
    // never sent to a server, which is the only reason this is safe to put in
    // a URL. Take it, use it, then scrub it out of the address bar and history.
    const frag = location.hash.slice(1);
    if (frag.startsWith('k=')) {
      history.replaceState(null, '', location.pathname + location.search);
      const id = new URLSearchParams(location.search).get('f');
      try {
        await download(id, await importKey(unb64(frag.slice(2))));
      } catch (e) { status(`Could not open that link: ${e.message}`); }
    }

    const saved = localStorage.getItem(LS_KEY);
    if (saved) {
      try { await useKey(await parseKey(saved)); } catch { showLocked('locked'); }
    } else {
      showLocked('locked');
    }

    $('#keybar').addEventListener('click', async (e) => {
      const act = e.target.dataset.act;
      if (act === 'unlock') {
        try { await useKey(await parseKey($('#vk').value)); status('Unlocked.'); }
        catch { status('That does not look like a vault key.'); }
      }
      if (act === 'create') {
        const key = await newKey();
        $('#newkey').textContent = await fmtKey(key);
        showLocked('fresh');
        $('#keybar').dataset.pending = await fmtKey(key);
      }
      if (act === 'copy') {
        await navigator.clipboard.writeText($('#newkey').textContent).catch(() => {});
        status('Copied. Now put it somewhere safe.');
      }
      if (act === 'saved') {
        await useKey(await parseKey($('#keybar').dataset.pending));
        delete $('#keybar').dataset.pending;
        status('Vault ready.');
      }
    });

    $('#picker').addEventListener('change', async (e) => {
      const files = [...e.target.files];
      e.target.value = '';
      let ok = 0;
      for (const f of files) if (await upload(f)) ok++;
      status(`${ok} of ${files.length} uploaded. Reload to see them listed.`);
    });

    document.addEventListener('click', async (e) => {
      const li = e.target.closest('.file');
      if (!li) return;
      const id = li.dataset.id;
      const act = e.target.dataset.act;
      try {
        if (act === 'get') await download(id);
        if (act === 'link') {
          if (!VK) return status('Unlock the vault first.');
          const ck = await unwrapCK(li.dataset.wrapped);
          const raw = b64url(await crypto.subtle.exportKey('raw', ck));
          await navigator.clipboard.writeText(`${location.origin}/vault?f=${id}#k=${raw}`);
          status('Link copied. It carries the key for this one file, so send it over something you trust.');
        }
        if (act === 'del') {
          await api('delete', { id });
          li.remove();
          status('Deleted.');
        }
      } catch (err) { status(err.message); }
    });
  }

  document.addEventListener('DOMContentLoaded', init);
})();
