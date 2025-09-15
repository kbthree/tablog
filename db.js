// db.js — tiny IndexedDB helpers used by the panel
const DB_NAME = 'tablog'; const DB_VER = 1; const STORE = 'events';

export function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VER);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const os = db.createObjectStore(STORE, { keyPath: 'id', autoIncrement: true });
        os.createIndex('ts', 'ts', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function getEventsPaged({ offset = 0, limit = 200, newestFirst = true } = {}) {
  const db = await openDB();
  return await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const idx = tx.objectStore(STORE).index('ts');
    const dir = newestFirst ? 'prev' : 'next';
    const req = idx.openCursor(null, dir);
    const out = [];
    let skipped = 0;
    req.onsuccess = () => {
      const cur = req.result;
      if (!cur) { resolve(out); return; }
      if (skipped < offset) { skipped++; cur.continue(); return; }
      out.push(cur.value);
      if (out.length >= limit) { resolve(out); return; }
      cur.continue();
    };
    req.onerror = () => reject(req.error);
  });
}

export async function countEvents() {
  const db = await openDB();
  return await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const req = tx.objectStore(STORE).count();
    req.onsuccess = () => resolve(req.result || 0);
    req.onerror = () => reject(req.error);
  });
}

export async function streamAllEvents(onChunk, chunkSize = 1000) {
  const db = await openDB();
  return await new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const idx = tx.objectStore(STORE).index('ts');
    const req = idx.openCursor(null, 'next');
    let buf = [];
    req.onsuccess = () => {
      const cur = req.result;
      if (!cur) {
        if (buf.length) onChunk(buf), buf = [];
        resolve();
        return;
      }
      buf.push(cur.value);
      if (buf.length >= chunkSize) { onChunk(buf); buf = []; }
      cur.continue();
    };
    req.onerror = () => reject(req.error);
  });
}
