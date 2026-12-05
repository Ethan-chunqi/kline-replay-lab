// Account 1 keeps the original wallet key and format so existing balances,
// positions and fills can be used directly, even by an already-open older tab.
import {createAccount} from './margin-engine.js?v=20261204';

const originalKey = 'bb-margin/v1/live';
const walletPrefix = 'bb-margin/v2/live/';
const selectedKey = 'bb-margin/v2/selected';
const identityKey = 'bb-margin/v2/browser-id';
const walletKey = id => id === '1' ? originalKey : walletPrefix + id;

function walletId(key) {
  if (key === originalKey) return '1';
  if (!key?.startsWith(walletPrefix)) return null;
  const suffix = key.slice(walletPrefix.length);
  const n = Number(suffix);
  return Number.isSafeInteger(n) && n >= 2 && String(n) === suffix ? suffix : null;
}

// A readwrite IndexedDB transaction also serializes tabs on browsers without Web Locks.
function openLockDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('bb-margin-write-lock', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('lock');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function createMarginAccounts() {
  const wallets = new Map();
  let selected = '1', persistent = true, lockDatabase, browserId;
  const blank = () => ({name:'', account:createAccount(), raw:null});

  function read(id) {
    if (!persistent) return wallets.get(id);
    const previous = wallets.get(id);
    let raw;
    try { raw = localStorage.getItem(walletKey(id)); }
    catch { persistent = false; return previous; }
    if (previous && previous.raw === raw) return previous;
    if (raw === null && id !== '1') {
      wallets.delete(id);
      return;
    }
    let saved;
    try { saved = JSON.parse(raw); } catch {}
    const wallet = {name:typeof saved?.name === 'string' ? saved.name : '', account:createAccount(saved?.account), raw};
    wallets.set(id, wallet);
    return wallet;
  }

  function refresh() {
    if (!persistent) return;
    const ids = new Set(['1']);
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const id = walletId(localStorage.key(i));
        if (id) ids.add(id);
      }
    } catch { persistent = false; return; }
    for (const id of ids) read(id);
    for (const id of wallets.keys()) if (!ids.has(id)) wallets.delete(id);
    if (!wallets.has(selected)) select('1');
  }

  function select(id) {
    if (!wallets.has(id)) return;
    selected = id;
    try { sessionStorage.setItem(selectedKey, id); } catch {}
  }

  function save(id, wallet) {
    wallets.set(id, wallet);
    if (!persistent) return;
    const raw = JSON.stringify(id === '1' ? {account:wallet.account} : {name:wallet.name, account:wallet.account});
    try { localStorage.setItem(walletKey(id), raw); wallet.raw = raw; }
    catch { persistent = false; }
  }

  async function withLock(key, work) {
    if (!persistent) return work();
    if (navigator.locks) return navigator.locks.request(key, work);
    let db;
    try { db = await (lockDatabase ??= openLockDatabase()); }
    catch { persistent = false; return work(); }
    return new Promise((resolve, reject) => {
      const tx = db.transaction('lock', 'readwrite');
      let result;
      tx.objectStore('lock').get(0).onsuccess = () => { result = work(); };
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error);
    });
  }

  function ensurePrimary() {
    return withLock(originalKey, () => {
      const primary = read('1');
      if (primary.raw === null) save('1', primary);
      if (persistent) {
        try { browserId = localStorage.getItem(identityKey); }
        catch { persistent = false; }
      }
      if (/^[a-f0-9]{32}$/.test(browserId)) return;
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      browserId = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
      if (persistent) {
        try { localStorage.setItem(identityKey, browserId); }
        catch { persistent = false; }
      }
    });
  }

  wallets.set('1', blank());
  refresh();
  try { select(sessionStorage.getItem(selectedKey) || '1'); } catch {}

  return {
    wallets,
    ready:ensurePrimary(),
    get browserCode() { return browserId?.slice(0, 8).toUpperCase() || ''; },
    get selected() { return selected; },
    get persistent() { return persistent; },
    select,
    sync(key) {
      if (key === null || key === identityKey) {
        if (key === null) refresh();
        void ensurePrimary();
      } else {
        const id = walletId(key);
        if (!id) return false;
        read(id);
        if (!wallets.has(selected)) select('1');
      }
      return true;
    },
    create(name) {
      return withLock(walletPrefix, () => {
        refresh();
        let next = 2;
        while (wallets.has(String(next))) next++;
        const wallet = blank();
        wallet.name = String(name || '').trim().slice(0, 32);
        const id = String(next);
        save(id, wallet);
        return id;
      });
    },
    change(id, apply) {
      return withLock(walletKey(id), () => {
        const wallet = read(id);
        if (wallet && apply(wallet)) save(id, wallet);
      });
    }
  };
}
