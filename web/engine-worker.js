'use strict';
importScripts(`engine-wasm.js${self.location.search}`);

const ready = createEngine({ locateFile: (file) => `${file}${self.location.search}` })
  .then((m) => m.cwrap('api', 'string', ['string', 'string', 'number']))
  .catch(() => postMessage({ failed: true }));

// Requests that belong to an older edit are dropped, so fast typing can't build up a backlog.
let queue = [], busy = false;
const breath = new MessageChannel();   // lets newer messages in between two calculations
onmessage = ({ data }) => {
  if (data.edit) {
    queue = queue.filter((q) => {
      const old = q.edit && q.edit < data.edit;
      if (old) postMessage({ id: q.id });
      return !old;
    });
  }
  queue.push(data);
  if (!busy) { busy = true; next(); }
};
breath.port1.onmessage = next;
async function next() {
  const api = await ready, q = queue.shift();
  if (!q || !api) { busy = false; return; }
  try {
    postMessage({ id: q.id, reply: api(q.path, q.body, q.degrees) });
  } catch {
    postMessage({ failed: true });
  }
  breath.port2.postMessage(0);
}
