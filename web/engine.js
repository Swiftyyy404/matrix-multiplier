'use strict';

// Where answers come from. On your computer that is the C++ program, over HTTP. On the website it is the
// same C++ compiled to WebAssembly, in a worker so typing never waits for it. Either way: engine(path, body, degrees).
const ONLINE = document.documentElement.dataset.engine === 'wasm';   // set by tools/site.mjs
const engine = (() => {
  if (!ONLINE) {
    const api = location.protocol.startsWith('http') ? '' : 'http://localhost:8080';
    return async (path, body, degrees) => (await fetch(`${api}/api/${path}${degrees ? '?angle=deg' : ''}`, { method: 'POST', body })).json();
  }
  const version = new URL(document.currentScript.src).search;
  const waiting = new Map();
  let worker, id = 0;
  const failed = () => {   // start afresh on the next call
    worker?.terminate();
    worker = null;
    for (const { reject } of waiting.values()) reject(new Error('engine stopped'));
    waiting.clear();
  };
  return (path, body, degrees, edit) => new Promise((resolve, reject) => {
    if (!worker) {
      worker = new Worker(`engine-worker.js${version}`);
      worker.onmessage = ({ data }) => {
        if (data.failed) { failed(); return; }
        const w = waiting.get(data.id);
        waiting.delete(data.id);
        if (data.reply == null) w?.reject(new Error('superseded')); else w?.resolve(JSON.parse(data.reply));
      };
      worker.onerror = failed;
    }
    waiting.set(++id, { resolve, reject });
    worker.postMessage({ id, path, body, degrees: +!!degrees, edit });
  });
})();
