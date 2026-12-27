'use strict';

// Counts visits with GoatCounter, without cookies and without loading any code from it. The total shows up
// beside the name once it is worth showing. If anything here fails, the calculator doesn't notice.
(() => {
  const SHOW_FROM = 500;
  const api = document.currentScript.dataset.counter;
  const home = new URL(document.querySelector('link[rel="canonical"]').href);
  const page = encodeURIComponent(home.pathname);

  const count = () => navigator.sendBeacon(`${api}/count?p=${page}&t=${encodeURIComponent('Matrix Multiplier')}&r=${encodeURIComponent(document.referrer)}&rnd=${Math.random().toString(36).slice(2, 7)}`);
  // Not previews, not automated browsers, and not people whose browser asks for privacy.
  if (location.host === home.host && !navigator.webdriver && !navigator.globalPrivacyControl) {
    if (document.visibilityState === 'visible') count();
    else document.addEventListener('visibilitychange', count, { once: true });
  }

  fetch(`${api}/counter/${page}.json`).then((r) => r.json()).then((d) => {
    const visits = +String(d.count).replace(/\D/g, '');   // arrives as "1 234"
    if (visits < SHOW_FROM) return;
    const p = document.createElement('p');
    p.id = 'visits';
    p.textContent = `${visits.toLocaleString('en-US')} visits`;
    document.querySelector('h1').after(p);
  }).catch(() => {});
})();
