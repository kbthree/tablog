import { getEventsPaged, streamAllEvents, countEvents } from '../db.js';

const statusEl = document.getElementById('status');
const logEl = document.getElementById('log');

const tabQuick = document.getElementById('tabQuick');
const tabRaw = document.getElementById('tabRaw');
const tabVisits = document.getElementById('tabVisits');

const controlsQuick = document.getElementById('controlsQuick');
const controlsRaw = document.getElementById('controlsRaw');
const controlsVisits = document.getElementById('controlsVisits');

const refreshQuickBtn = document.getElementById('refreshQuick');
const filterQuickEl = document.getElementById('filterQuick');
const closeDupesAllBtn = document.getElementById('closeDupesAll');

const refreshRawBtn = document.getElementById('refreshRaw');
const filterRawEl = document.getElementById('filterRaw');
const limitRawEl = document.getElementById('limitRaw');

const refreshVisitsBtn = document.getElementById('refreshVisits');
const groupingEl = document.getElementById('grouping');
const filterVisitsEl = document.getElementById('filterVisits');

function host(url) { try { return new URL(url).host; } catch { return ''; } }
function extIcon() { return chrome.runtime.getURL('icons/128.png'); }
function isHttpUrl(u){ return /^https?:\/\//i.test(u || ''); }
function iconFor(url, favIconUrl) {
  if (favIconUrl && isHttpUrl(favIconUrl)) return favIconUrl;
  const h = host(url);
  if (h) return `https://${h}/favicon.ico`;
  return extIcon();
}
function fmtTs(ts) { try { return new Date(ts).toLocaleString(); } catch { return String(ts); } }
function matchesFilter(obj, q) { if (!q) return true; q = q.toLowerCase(); return JSON.stringify(obj).toLowerCase().includes(q); }

async function getOpenTabs() {
  const res = await chrome.runtime.sendMessage({ type: 'GET_OPEN_TABS_SNAPSHOT' });
  if (!res?.ok) throw new Error(res?.error||'failed');
  return res.tabs || [];
}
function renderSection(title, items, renderItem) {
  const sec = document.createElement('div'); sec.className = 'section';
  const h3 = document.createElement('h3'); h3.textContent = title; sec.appendChild(h3);
  const list = document.createElement('div'); list.className = 'cardlist';
  if (!items.length) { const p=document.createElement('div'); p.className='meta'; p.textContent='(none)'; list.appendChild(p); }
  for (const it of items) list.appendChild(renderItem(it));
  sec.appendChild(list); return sec;
}
function openActions(url, tabId, windowId) {
  const actions = document.createElement('div'); actions.className='actions';
  const openBtn = document.createElement('button'); openBtn.textContent = tabId ? 'Focus' : 'Open';
  openBtn.onclick = async ()=>{
    if (tabId && windowId) await chrome.runtime.sendMessage({ type:'FOCUS_TAB', tabId, windowId });
    else await chrome.runtime.sendMessage({ type:'OPEN_URL', url });
  };
  const moveBtn = document.createElement('button'); moveBtn.textContent = 'Move here';
  moveBtn.onclick = async ()=>{ const cw = await chrome.windows.getCurrent(); if (tabId) await chrome.runtime.sendMessage({ type:'MOVE_TAB_TO_WINDOW', tabId, windowId: cw.id }); };
  const closeBtn = document.createElement('button'); closeBtn.textContent = '✕';
  closeBtn.title = 'Close tab';
  closeBtn.onclick = async ()=>{ if (tabId) { await chrome.runtime.sendMessage({ type:'CLOSE_TAB', tabId }); refreshQuick(); } };
  actions.appendChild(openBtn);
  if (tabId) actions.appendChild(moveBtn);
  if (tabId) actions.appendChild(closeBtn);
  return actions;
}
function buildWindowsSummary(tabs) {
  const byWin = new Map();
  for (const t of tabs) {
    let w = byWin.get(t.windowId);
    if (!w) { w = { windowId: t.windowId, tabs: [] }; byWin.set(t.windowId, w); }
    w.tabs.push(t);
  }
  return Array.from(byWin.values()).sort((a,b)=> a.windowId - b.windowId);
}

async function refreshQuick() {
  statusEl.textContent = 'Gathering open tabs…';

  const [tabs, displays, allWindows] = await Promise.all([
    getOpenTabs(),
    new Promise(resolve => chrome.system.display.getInfo(resolve)),
    new Promise(resolve => chrome.windows.getAll(resolve))
  ]);

  const q = filterQuickEl.value.trim().toLowerCase();
  const openNow = tabs.filter(t => !q || JSON.stringify(t).toLowerCase().includes(q));

  const wrap = document.createElement('div');

  const windowColors = ['#f0f8ff', '#f5f5dc', '#fff0f5', '#f0fff0', '#fafad2'];
  const windowIdToColor = new Map();
  let colorIndex = 0;

  const allWindowIds = [...new Set(tabs.map(t => t.windowId))].sort((a, b) => a - b);
  for (const winId of allWindowIds) {
    windowIdToColor.set(winId, windowColors[colorIndex % windowColors.length]);
    colorIndex++;
  }

  const specialTabs = [];
  const groupedByHost = new Map();

  const isSpecial = (t) => host(t.url).endsWith('meet.google.com') || host(t.url).endsWith('youtube.com');

  for (const t of openNow) {
    if (isSpecial(t)) {
      specialTabs.push(t);
    } else {
      const h = host(t.url) || 'other';
      if (!groupedByHost.has(h)) {
        groupedByHost.set(h, []);
      }
      groupedByHost.get(h).push(t);
    }
  }

  specialTabs.sort((a, b) => {
    const aIsMeeting = host(a.url).endsWith('meet.google.com') && a.audible;
    const bIsMeeting = host(b.url).endsWith('meet.google.com') && b.audible;
    if (aIsMeeting && !bIsMeeting) return -1;
    if (!aIsMeeting && bIsMeeting) return 1;
    return 0;
  });

  if (specialTabs.length > 0) {
    wrap.appendChild(renderSection('Priority', specialTabs, (t) => {
      const card = document.createElement('div');
      card.className = 'card';
      card.style.backgroundColor = windowIdToColor.get(t.windowId);
      const isMeeting = host(t.url).endsWith('meet.google.com') && t.audible;
      if (isMeeting) {
        card.innerHTML = `<div><strong>Active Meeting</strong></div>`;
        const actions = document.createElement('div');
        actions.className = 'actions';
        const focusBtn = document.createElement('button');
        focusBtn.textContent = 'Focus';
        focusBtn.onclick = async () => {
          await chrome.runtime.sendMessage({ type: 'FOCUS_TAB', tabId: t.tabId, windowId: t.windowId });
        };
        actions.appendChild(focusBtn);
        card.appendChild(actions);
      } else {
        card.innerHTML = `
          <div>
            <img class="favicon" referrerpolicy="no-referrer" src="${iconFor(t.url, t.favIconUrl)}"/>
            <strong>${t.title || t.url}</strong>
            <div class="meta">${host(t.url)}</div>
          </div>`;
        card.appendChild(openActions(t.url, t.tabId, t.windowId));
      }
      return card;
    }));
  }

  const sortedHosts = Array.from(groupedByHost.keys()).sort();
  const googleSites = sortedHosts.filter(h => h.endsWith('google.com'));
  const otherSites = sortedHosts.filter(h => !h.endsWith('google.com'));

  const renderHostGroup = (h) => {
    const hostTabs = groupedByHost.get(h);
    wrap.appendChild(renderSection(h, hostTabs, (t) => {
      const card = document.createElement('div');
      card.className = 'card';
      card.style.backgroundColor = windowIdToColor.get(t.windowId);
      card.innerHTML = `
        <div>
          <img class="favicon" referrerpolicy="no-referrer" src="${iconFor(t.url, t.favIconUrl)}"/>
          <strong>${t.title || t.url}</strong>
          <div class="meta">${host(t.url)}</div>
        </div>`;
      card.appendChild(openActions(t.url, t.tabId, t.windowId));
      return card;
    }));
  };

  googleSites.forEach(renderHostGroup);
  otherSites.forEach(renderHostGroup);

  function getDisplayForWindow(win) {
    for (const display of displays) {
      const d = display.bounds;
      if (win.left >= d.left && win.left < (d.left + d.width) && win.top >= d.top && win.top < (d.top + d.height)) {
        return display;
      }
    }
    return displays.find(d => d.isPrimary) || displays[0];
  }

  const windowMap = new Map(allWindows.map(w => [w.id, w]));
  const wins = buildWindowsSummary(openNow);

  wrap.appendChild(renderSection('Windows', wins, (w) => {
    const card = document.createElement('div');
    card.className = 'card';
    card.style.backgroundColor = windowIdToColor.get(w.windowId);

    const fullWindow = windowMap.get(w.windowId);
    const display = fullWindow ? getDisplayForWindow(fullWindow) : null;
    const displayName = display ? display.name : `Window ${w.windowId}`;

    const title = document.createElement('div');
    title.innerHTML = `<strong>${displayName}</strong><div class="meta">${w.tabs.length} tabs</div>`;
    const actions = document.createElement('div');
    actions.className = 'actions';
    const focusBtn = document.createElement('button');
    focusBtn.textContent = 'Focus';
    focusBtn.onclick = async () => { await chrome.windows.update(w.windowId, { focused: true }); };
    const closeBtn = document.createElement('button');
    closeBtn.textContent = 'Close window';
    closeBtn.onclick = async () => { await chrome.runtime.sendMessage({ type: 'CLOSE_WINDOW', windowId: w.windowId }); refreshQuick(); };
    const dedupeBtn = document.createElement('button');
    dedupeBtn.textContent = 'Close duplicates (here)';
    dedupeBtn.onclick = async () => { await chrome.runtime.sendMessage({ type: 'CLOSE_DUPLICATES', scope: 'window', windowId: w.windowId, mode: 'originPath' }); refreshQuick(); };
    actions.appendChild(focusBtn);
    actions.appendChild(dedupeBtn);
    actions.appendChild(closeBtn);
    card.appendChild(title);
    card.appendChild(actions);
    return card;
  }));

  logEl.innerHTML = '';
  logEl.appendChild(wrap);
  statusEl.textContent = `${openNow.length} open tabs • ${wins.length} windows`;
}

// RAW
function renderRaw(events, q) {
  logEl.innerHTML = '';
  for (const ev of events) {
    if (!matchesFilter(ev, q)) continue;
    const row = document.createElement('div'); row.className = 'rowItem';
    const left = document.createElement('div'); const right = document.createElement('div'); right.className='actions';
    const url = ev?.tab?.url || ''; const title = ev?.tab?.title || ''; const favi = ev?.tab?.favIconUrl || '';
    left.innerHTML = `
      <div><span class="type">${ev.type}</span></div>
      <div class="meta">${fmtTs(ev.ts)} • tab:${ev.tab?.tabId ?? ''} • win:${ev.tab?.windowId ?? ''} • ${host(url)}</div>
      <div>
        <img class="favicon" referrerpolicy="no-referrer" src="${iconFor(url, favi)}"/>
        <a class="url" href="${url}" target="_blank" rel="noreferrer">${title || url}</a>
      </div>
      <div class="meta">${JSON.stringify(ev.data || {})}</div>`;
    const openBtn = document.createElement('button'); openBtn.textContent='Open'; openBtn.onclick=()=>{ if (url) chrome.tabs.create({ url }); };
    right.appendChild(openBtn);
    row.appendChild(left); row.appendChild(right); logEl.appendChild(row);
  }
}
async function refreshRaw() {
  statusEl.textContent = 'Loading raw…';
  const q = filterRawEl.value.trim();
  const limit = parseInt(limitRawEl.value || '200', 10);
  const events = await getEventsPaged({ offset: 0, limit, newestFirst: true });
  renderRaw(events, q);
  const total = await countEvents().catch(()=>null);
  statusEl.textContent = total != null ? `${events.length} raw shown • ${total} total` : `${events.length} raw shown`;
}

// VISITS
function canonicalKey(url, grouping='exact') { try { const u=new URL(url); return grouping==='originPath' ? `${u.origin}${u.pathname}` : u.href; } catch { return url||''; } }
function pathOf(url) { try { return new URL(url).pathname; } catch { return ''; } }
async function buildVisits(grouping='exact', sinceDays=30) {
  const visits = new Map();
  const open = { dwell:new Map(), visible:new Map(), media:new Map(), audible:new Map() };
  const curUrl = new Map();
  const cutoff = Date.now() - sinceDays*86400000;

  function ensure(url, tab, title, ts) {
    const k = canonicalKey(url, grouping);
    let v = visits.get(k);
    if (!v) {
      v = { url, canonical: canonicalKey(url, 'originPath'), host: host(url), path: pathOf(url),
            titleFirst: title||null, titleLast: title||null, firstTs: ts, lastTs: ts,
            navCount: 0, sessions: 0, activeMs: 0, visibleMs: 0, mediaMs: 0, audibleMs: 0,
            tabs: new Set(), windows: new Set() };
      visits.set(k, v);
    }
    v.tabs.add(tab?.tabId??-1); v.windows.add(tab?.windowId??-1);
    v.titleLast = title || v.titleLast;
    v.firstTs = Math.min(v.firstTs, ts); v.lastTs = Math.max(v.lastTs, ts);
    return { k, v };
  }
  function close(map, tabId, ts, field) { const s = map.get(tabId); if (s) { const v = visits.get(s.k); if (v) v[field] += Math.max(0, ts - s.ts); map.delete(tabId); } }
  function closeAll(tabId, ts) { close(open.dwell, tabId, ts, 'activeMs'); close(open.visible, tabId, ts, 'visibleMs'); close(open.media, tabId, ts, 'mediaMs'); close(open.audible, tabId, ts, 'audibleMs'); }

  await streamAllEvents((arr) => {
    for (const ev of arr) {
      if (ev.ts && ev.ts < cutoff) continue;
      const t = ev.tab || {}; const url = t.url || curUrl.get(t.tabId) || ''; const ts = ev.ts || Date.now();
      const { k, v } = ensure(url, t, t.title, ts);
      if (ev.type === 'NAV_COMMITTED' || (ev.type==='TAB_UPDATED' && ev.data?.changeInfo?.url)) { closeAll(t.tabId, ts); curUrl.set(t.tabId, url); v.navCount += 1; }
      if (ev.type === 'DWELL_START') { open.dwell.set(t.tabId, { ts, k }); v.sessions += 1; continue; }
      if (ev.type === 'DWELL_END') { close(open.dwell, t.tabId, ts, 'activeMs'); continue; }
      if (ev.type === 'PAGE_VISIBILITY') { if (ev.data?.visible===true) open.visible.set(t.tabId, { ts, k }); else close(open.visible, t.tabId, ts, 'visibleMs'); continue; }
      if (ev.type === 'MEDIA_PLAY') { open.media.set(t.tabId, { ts, k }); continue; }
      if (ev.type === 'MEDIA_PAUSE') { close(open.media, t.tabId, ts, 'mediaMs'); continue; }
      if (ev.type === 'MEDIA_AUDIBLE_ON') { open.audible.set(t.tabId, { ts, k }); continue; }
      if (ev.type === 'MEDIA_AUDIBLE_OFF') { close(open.audible, t.tabId, ts, 'audibleMs'); continue; }
    }
  }, 2000);

  for (const v of visits.values()) { v.tabs = Array.from(v.tabs).filter(x=>x!==-1); v.windows = Array.from(v.windows).filter(x=>x!==-1); }
  return visits;
}
function renderVisitsTable(visits, q) {
  const rows = []; for (const v of visits.values()) if (matchesFilter(v, q)) rows.push(v);
  rows.sort((a,b)=> (b.activeMs - a.activeMs) || (b.lastTs - a.lastTs));
  const tbl = document.createElement('table');
  tbl.innerHTML = `<thead><tr>
    <th>Page</th><th>Host</th><th>First</th><th>Last</th><th>Active</th><th>Visible</th><th>Media</th><th>Audible</th><th>Sessions</th><th>Navs</th>
  </tr></thead><tbody></tbody>`;
  const tb = tbl.querySelector('tbody');
  function human(ms) { const s=Math.floor(ms/1000), h=Math.floor(s/3600), m=Math.floor((s%3600)/60), sec=s%60; return (h?`${h}h `:'')+(m?`${m}m `:'')+`${sec}s`; }
  for (const v of rows) {
    const tr = document.createElement('tr');
    tr.innerHTML = `<td>
      <img class="favicon" referrerpolicy="no-referrer" src="${iconFor(v.url, '')}"/>
      <a class="url" href="${v.url}" target="_blank" rel="noreferrer">${v.titleLast || v.url}</a></td>
    <td>${v.host}</td><td>${fmtTs(v.firstTs)}</td><td>${fmtTs(v.lastTs)}</td>
    <td>${human(v.activeMs)}</td><td>${human(v.visibleMs)}</td><td>${human(v.mediaMs)}</td><td>${human(v.audibleMs)}</td>
    <td>${v.sessions}</td><td>${v.navCount}</td>`;
    tb.appendChild(tr);
  }
  logEl.innerHTML = ''; logEl.appendChild(tbl);
}
async function refreshVisits() {
  statusEl.textContent = 'Computing visits…';
  const visits = await buildVisits('originPath', 30);
  renderVisitsTable(visits, filterVisitsEl.value.trim());
  statusEl.textContent = `${visits.size} visits (30d)`;
}

closeDupesAllBtn.addEventListener('click', async ()=>{
  await chrome.runtime.sendMessage({ type:'CLOSE_DUPLICATES', scope:'all', mode:'originPath' });
  await refreshQuick();
});

function setActiveTab(which) {
  tabQuick.classList.toggle('active', which==='quick');
  tabRaw.classList.toggle('active', which==='raw');
  tabVisits.classList.toggle('active', which==='visits');
  controlsQuick.style.display = which==='quick' ? '' : 'none';
  controlsRaw.style.display = which==='raw' ? '' : 'none';
  controlsVisits.style.display = which==='visits' ? '' : 'none';
  if (which==='quick') refreshQuick();
  if (which==='raw') refreshRaw();
  if (which==='visits') refreshVisits();
}
tabQuick.addEventListener('click', ()=>setActiveTab('quick'));
tabRaw.addEventListener('click', ()=>setActiveTab('raw'));
tabVisits.addEventListener('click', ()=>setActiveTab('visits'));
refreshQuickBtn.addEventListener('click', refreshQuick);
refreshRawBtn.addEventListener('click', refreshRaw);
refreshVisitsBtn.addEventListener('click', refreshVisits);
setActiveTab('quick');
