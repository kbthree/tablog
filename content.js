// content.js — minimal capture
(function () {
  function hasRuntime() {
    try { return typeof chrome !== 'undefined' && chrome.runtime && !!chrome.runtime.id; }
    catch { return false; }
  }
  let port = null;
  function connect() {
    if (!hasRuntime()) return;
    try { port = chrome.runtime.connect({ name: 'content' }); } catch (e) { port = null; }
  }
  connect();
  function post(type, data) { try { port && port.postMessage({ type, data, ts: Date.now() }); } catch {} }

  function sendVis() { post('PAGE_VISIBILITY', { visible: document.visibilityState === 'visible' }); }
  document.addEventListener('visibilitychange', sendVis, { passive: true });
  window.addEventListener('pageshow', sendVis, { passive: true });
  window.addEventListener('pagehide', sendVis, { passive: true });
  sendVis();

  function wireMedia() {
    try {
      const media = Array.from(document.querySelectorAll('video,audio'));
      media.forEach(m => {
        m.addEventListener('play', () => post('MEDIA_PLAY', { src: m.currentSrc || m.src || null }), { passive: true });
        m.addEventListener('pause', () => post('MEDIA_PAUSE', { src: m.currentSrc || m.src || null }), { passive: true });
        m.addEventListener('volumechange', () => post('MEDIA_VOLUME', { muted: m.muted, vol: m.volume }), { passive: true });
      });
    } catch {}
  }
  wireMedia();
  const obs = new MutationObserver(() => wireMedia());
  obs.observe(document.documentElement || document.body, { childList: true, subtree: true });
})();