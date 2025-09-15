// background.js — v0.3.0 (simple side-panel + logger + tab actions)

chrome.runtime.onInstalled.addListener(async () => {
  try {
    if (chrome.sidePanel?.setPanelBehavior) {
      await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
    }
  } catch (e) { console.warn('setPanelBehavior failed', e); }
});

chrome.commands.onCommand.addListener(async (cmd) => {
  if (cmd !== 'toggle-panel') return;
  try { await chrome.sidePanel?.open?.({}); } catch (e) {}
});

const DB_NAME = 'tablog'; const DB_VER = 1; const STORE = 'events';
function openDB() {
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
async function saveEvent(ev) {
  try {
    const db = await openDB();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).add(ev);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (e) { console.warn('saveEvent failed', e); }
}
async function tabSnapshot(tabId) {
  try {
    const t = await chrome.tabs.get(tabId);
    return {
      tabId: t.id, windowId: t.windowId, url: t.url, title: t.title,
      favIconUrl: t.favIconUrl || '', groupId: (t.groupId ?? -1),
      audible: !!t.audible, discarded: !!t.discarded, pinned: !!t.pinned
    };
  } catch { return { tabId, windowId: -1 }; }
}

chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'content') return;
  port.onMessage.addListener(async (msg) => {
    try {
      const ts = msg.ts || Date.now();
      const tabId = port?.sender?.tab?.id;
      const snap = tabId ? await tabSnapshot(tabId) : null;
      await saveEvent({ ts, type: msg.type, tab: snap, data: msg.data || {} });
    } catch (e) { console.warn('onMessage save error', e); }
  });
});
chrome.webNavigation.onCommitted.addListener(async (details) => {
  try {
    await saveEvent({ ts: Date.now(), type: 'NAV_COMMITTED',
      tab: { tabId: details.tabId, windowId: details.windowId },
      data: { details, revisit: details.frameId !== 0 } });
  } catch (e) { console.warn('nav commit log error', e); }
});
let current = null;
async function startDwell(tabId, windowId, now = Date.now()) {
  if (current && current.tabId === tabId && current.windowId === windowId) return;
  await endDwell(now);
  current = { tabId, windowId };
  await saveEvent({ ts: now, type: 'DWELL_START', tab: { tabId, windowId }, data: {} });
}
async function endDwell(now = Date.now()) {
  if (!current) return;
  await saveEvent({ ts: now, type: 'DWELL_END', tab: { tabId: current.tabId, windowId: current.windowId }, data: {} });
  current = null;
}
chrome.tabs.onActivated.addListener(({ tabId, windowId }) => { startDwell(tabId, windowId); });
chrome.windows.onFocusChanged.addListener(async (winId) => {
  if (winId === chrome.windows.WINDOW_ID_NONE) { await endDwell(); return; }
  const [t] = await chrome.tabs.query({ active: true, windowId: winId });
  if (t) startDwell(t.id, t.windowId);
});
chrome.tabs.onRemoved.addListener(async (tabId) => { if (current?.tabId === tabId) await endDwell(); });

function keyFor(url, mode) {
  try { const u = new URL(url); return mode === 'originPath' ? `${u.origin}${u.pathname}` : u.href; }
  catch { return url || ''; }
}
const ELIGIBLE_RE = /^https?:\/\//i;
async function closeDuplicates({ scope = 'all', windowId = null, mode = 'originPath' } = {}) {
  const query = scope === 'window' && windowId ? { windowId } : {};
  const tabs = await chrome.tabs.query(query);
  const groups = new Map();
  for (const t of tabs) {
    if (!ELIGIBLE_RE.test(t.url || '')) continue;
    const k = keyFor(t.url, mode); if (!k) continue;
    const score = (t.active ? 2 : 0) + (t.pinned ? 1 : 0);
    const e = groups.get(k) || { keep: null, others: [] };
    if (!e.keep || score > e.keep.score || (score === e.keep.score && t.index < e.keep.index)) {
      if (e.keep) e.others.push(e.keep.tab);
      e.keep = { tab: t, score, index: t.index };
    } else {
      e.others.push(t);
    }
    groups.set(k, e);
  }
  const toClose = [];
  for (const e of groups.values()) for (const t of e.others) {
    if (t.pinned && !e.keep.tab.pinned) continue;
    toClose.push(t.id);
  }
  if (toClose.length) await chrome.tabs.remove(toClose);
  return { closed: toClose.length };
}

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    try {
      if (msg?.type === 'GET_OPEN_TABS_SNAPSHOT') {
        const wins = await chrome.windows.getAll({ populate: true, windowTypes: ['normal'] });
        const tabs = [];
        for (const w of wins) for (const t of (w.tabs || [])) {
          tabs.push({
            tabId: t.id, windowId: t.windowId, index: t.index,
            url: t.url, title: t.title, pinned: t.pinned,
            audible: !!t.audible, discarded: !!t.discarded, groupId: t.groupId ?? -1,
            muted: !!t.mutedInfo?.muted, active: !!t.active, favIconUrl: t.favIconUrl || ''
          });
        }
        sendResponse({ ok: true, tabs }); return;
      }
      if (msg?.type === 'FOCUS_TAB') {
        await chrome.windows.update(msg.windowId, { focused: true });
        await chrome.tabs.update(msg.tabId, { active: true });
        sendResponse({ ok: true }); return;
      }
      if (msg?.type === 'OPEN_URL') {
        const tab = await chrome.tabs.create({ url: msg.url, active: true });
        sendResponse({ ok: true, tabId: tab.id, windowId: tab.windowId }); return;
      }
      if (msg?.type === 'MOVE_TAB_TO_WINDOW') {
        await chrome.tabs.move(msg.tabId, { windowId: msg.windowId, index: -1 });
        await chrome.windows.update(msg.windowId, { focused: true });
        await chrome.tabs.update(msg.tabId, { active: true });
        sendResponse({ ok: true }); return;
      }
      if (msg?.type === 'CLOSE_TAB') {
        await chrome.tabs.remove(msg.tabId); sendResponse({ ok: true }); return;
      }
      if (msg?.type === 'CLOSE_WINDOW') {
        await chrome.windows.remove(msg.windowId); sendResponse({ ok: true }); return;
      }
      if (msg?.type === 'CLOSE_DUPLICATES') {
        const res = await closeDuplicates({ scope: msg.scope, windowId: msg.windowId, mode: msg.mode || 'originPath' });
        sendResponse({ ok: true, ...res }); return;
      }
    } catch (e) {
      sendResponse({ ok: false, error: String(e) });
    }
  })();
  return true;
});
