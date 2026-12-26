'use strict';

// The board is laid out so position explains the maths: the first matrix sits bottom left,
// each one it is multiplied by sits top right of the running product, and every answer
// lands where its row and its column cross.
//
//            B      C
//     A     AB    ABC

const API = location.protocol.startsWith('http') ? '' : 'http://localhost:8080';
const MAXN = 8;                                 // rows / columns per matrix
const NAMES = [...'ABCDEFGHIJK'];               // up to 11 matrices = 10 multiplications
const MAXM = NAMES.length;
const ALLOWED_KEY = /^[0-9.+\-\/*^()eE√π°sqrtincoapbSQRTINCOAPB]$/;
const PLAIN3 = /^[+-]?(?:\d+\.?\d{0,3}|\.\d{1,3})$/;  // already shown as typed, no preview needed

const { animate, spring, stagger, computePosition, offset, flip, shift } = window.UI;
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const coarse = matchMedia('(pointer: coarse)');

// ------------------------------------------------------------------ small helpers

const $ = (s) => document.querySelector(s);
function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k in e && k !== 'list') e[k] = v;
    else e.setAttribute(k, v);
  }
  if (tag === 'button') e.type = 'button';
  e.append(...kids.filter((x) => x != null));
  return e;
}
const icon = (name, size = 20) => window.UI.icon(window.UI[name], { width: size, height: size, 'stroke-width': 2, 'aria-hidden': 'true' });
// Two actions no icon set covers: a diagonal of ones, and a flip across the diagonal.
function drawn(paths) {
  const t = document.createElement('template');
  t.innerHTML = `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
  return t.content.firstChild;
}
const identityIcon = () => drawn('<rect x="3" y="3" width="5" height="5" rx="1"/><rect x="9.5" y="9.5" width="5" height="5" rx="1"/><rect x="16" y="16" width="5" height="5" rx="1"/>');
const transposeIcon = () => drawn('<path d="M4 4l16 16" stroke-dasharray="2 4"/><path d="M11 4h6a3 3 0 0 1 3 3v6"/><path d="M4 11v6a3 3 0 0 0 3 3h6"/>');

const tone = (k) => (k % 2 ? 'yellow' : 'blue');   // matrices take turns

const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
};
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// ------------------------------------------------------------------ state

let nextId = 1;
const matrix = (rows, cols, cells) => ({ id: nextId++, rows, cols, cells });
const grid = (rows, cols, fn) => Array.from({ length: rows }, (_, i) => Array.from({ length: cols }, (_, j) => fn(i, j)));
const blank = (rows, cols) => matrix(rows, cols, grid(rows, cols, () => ''));
const clone = (m) => ({ ...m, cells: m.cells.map((r) => r.slice()) });
const cloneAll = (ms) => ms.map(clone);
const norm = (v) => (v === '' ? '0' : v);
const sameMatrix = (x, y) => x.rows === y.rows && x.cols === y.cols &&
  x.cells.every((r, i) => r.every((v, j) => norm(v) === norm(y.cells[i][j])));
const sameChain = (xs, ys) => xs.length === ys.length && xs.every((x, k) => sameMatrix(x, ys[k]));

const validSaved = (m) => m && m.rows >= 1 && m.cols >= 1 && m.rows <= MAXN && m.cols <= MAXN && Array.isArray(m.cells) &&
  m.cells.length === m.rows && m.cells.every((r) => Array.isArray(r) && r.length === m.cols && r.every((v) => typeof v === 'string'));
const validChain = (ms) => Array.isArray(ms) && ms.length >= 2 && ms.length <= MAXM && ms.every(validSaved) &&
  ms.every((m, k) => k === 0 || ms[k - 1].cols === m.rows);
const adopt = (ms) => ms.map((m) => matrix(m.rows, m.cols, m.cells.map((r) => r.slice())));

function loadSaved() {
  const s = store.get('mm.chain', null);
  if (s && validChain(s.mats)) return adopt(s.mats);
  const old = store.get('mm.inputs', null);  // saved by the two-matrix version
  if (old && validChain([old.A, old.B])) return adopt([old.A, old.B]);
  return [
    matrix(2, 3, [['2', '0', '1'], ['1', '3', '-1']]),
    matrix(3, 2, [['4', '1'], ['2', '5'], ['3', '2']]),
  ];
}

let mats = loadSaved();
let angle = store.get('mm.angle', 'deg') === 'rad' ? 'rad' : 'deg';
const PLACES = [0, 1, 2, 3, 4, 6, 8, 10];
const settings = { places: 3, form: 'decimal', group: false, theme: 'auto', ...store.get('mm.settings', null) };
if (!PLACES.includes(settings.places)) settings.places = 3;
let answers = null;    // { steps: [{ rows, cols, cells: [{f,d,x,a}] }], mats, angle }; steps[s-1] = first s+1 matrices
let history = store.get('mm.history', []);
if (!Array.isArray(history)) history = [];
history = history.filter((h) => h && Array.isArray(h.cells)).map((h) => (h.mats ? h : { ...h, mats: [h.a, h.b] }))
  .filter((h) => validChain(h.mats));

const final = () => answers && answers.steps[answers.steps.length - 1];

// How an engine value is shown under the current settings.
let shownAs = new WeakMap();
function present(c) {
  let p = shownAs.get(c);
  if (p) return p;
  const { text, exact } = roundExact(c.f, settings.places);
  p = { d: text, exact: exact && !c.a, stack: null };
  if (settings.form === 'fraction' && !c.a && c.f.includes('/')) {
    const [n, d] = c.f.split('/');
    if (n.length <= 7 && d.length <= 7) p.stack = { n: pretty(n), d };
  }
  p.copy = p.stack ? c.f : p.d;
  p.text = p.stack ? pretty(c.f) : shorten(p.d);
  p.wide = p.stack ? p.stack : p.text;
  shownAs.set(c, p);
  return p;
}
const cellValue = (s) => { try { return evalExpr(s, angle === 'deg'); } catch { return null; } };

// ------------------------------------------------------------------ undo

const undoStack = [], redoStack = [];
let typingIn = null;   // one undo step per visit to a cell, not per key press

const snapshot = () => ({ mats: cloneAll(mats), angle });
function pushUndo() {
  undoStack.push(snapshot());
  if (undoStack.length > 200) undoStack.shift();
  redoStack.length = 0;
  typingIn = null;
}
function travel(from, to) {
  const s = from.pop();
  if (!s) return;
  to.push(snapshot());
  typingIn = null;
  mats = s.mats;
  if (s.angle !== angle) showAngle(s.angle);
  sync();
}
const undo = () => travel(undoStack, redoStack);
const redo = () => travel(redoStack, undoStack);

// ------------------------------------------------------------------ editing matrices

// dims[0] = rows of the first matrix, dims[k] = columns of matrix k-1 = rows of matrix k.
const dims = () => [mats[0].rows, ...mats.map((m) => m.cols)];
function reshape(m, rows, cols) {
  if (m.rows === rows && m.cols === cols) return m;
  return { id: m.id, rows, cols, cells: grid(rows, cols, (i, j) => m.cells[i]?.[j] ?? '') };
}
function relink(k) {  // matrix k changed shape: neighbours follow so every product stays defined
  if (mats[k - 1]) mats[k - 1] = reshape(mats[k - 1], mats[k - 1].rows, mats[k].rows);
  if (mats[k + 1]) mats[k + 1] = reshape(mats[k + 1], mats[k].cols, mats[k + 1].cols);
}
function setSize(k, rows, cols) {
  if (mats[k].rows === rows && mats[k].cols === cols) return;
  pushUndo();
  mats[k] = reshape(mats[k], rows, cols);
  relink(k);
  sync();
}
function put(k, rows, cols, fn) {
  pushUndo();
  mats[k] = { id: mats[k].id, rows, cols, cells: grid(rows, cols, fn) };
  relink(k);
  sync();
}
const randomInt = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
function randomize(k, fractions) {
  const { rows, cols } = mats[k];
  put(k, rows, cols, () => (fractions ? `${randomInt(-9, 9)}/${randomInt(1, 6)}`.replace(/\/1$/, '') : String(randomInt(-9, 9))));
}
function addMatrix() {
  if (mats.length >= MAXM) return;
  pushUndo();
  const n = mats[mats.length - 1].cols;
  mats.push(blank(n, n));
  sync();
  focusCell(mats.length - 1, 0, 0);
  stage.scrollTo({ left: stage.scrollWidth, behavior: calm.matches ? 'auto' : 'smooth' });  // long chains run off screen
}
function removeMatrix(k) {
  if (mats.length <= 2) return;
  pushUndo();
  mats.splice(k, 1);
  if (k > 0 && k < mats.length) relink(k - 1);
  sync();
}
// Loads an answer into matrix k. Uses the full value (exact fractions where possible), not the rounded one.
function useAs(k, r) {
  if (!r || !mats[k]) return;
  remember();
  put(k, r.rows, r.cols, (i, j) => r.cells[i * r.cols + j].f);
}
function pasteGrid(k, i, j, rows) {
  pushUndo();
  const block = rows.length > 1 && rows.every((r) => r.length === rows[0].length);
  if (block && i === 0 && j === 0) {
    mats[k] = reshape(mats[k], Math.min(MAXN, rows.length), Math.min(MAXN, rows[0].length));
    relink(k);
  }
  const m = mats[k];
  if (rows.length > 1) {
    rows.forEach((row, r) => row.forEach((v, c) => { if (i + r < m.rows && j + c < m.cols) m.cells[i + r][j + c] = clean(v); }));
  } else {  // a single line flows on through the cells
    let n = i * m.cols + j;
    for (const v of rows[0]) {
      if (n >= m.rows * m.cols) break;
      m.cells[Math.floor(n / m.cols)][n % m.cols] = clean(v);
      n++;
    }
  }
  sync();
}
const pretty = (v) => v.replace(/-/g, '−').replace(/\*/g, '×');   // what people see
const clean = (v) => v.replace(/−/g, '-').replace(/[×·]/g, '*').replace(/\s+/g, '').toLowerCase();

// ------------------------------------------------------------------ tiles

const stage = $('#stage'), board = $('#board');
const tiles = new Map();    // key -> element, so a tile keeps its identity when things move
const groups = new Map();   // key -> element
const NSVG = 'http://www.w3.org/2000/svg';
const wires = document.createElementNS(NSVG, 'svg');
wires.id = 'wires';
wires.setAttribute('aria-hidden', 'true');
wires.innerHTML = '<defs><linearGradient id="wire" gradientUnits="userSpaceOnUse"><stop offset=".25" stop-color="var(--blue)"/><stop offset=".75" stop-color="var(--yellow)"/></linearGradient></defs>';
const bandRow = el('div', { class: 'band' }), bandCol = el('div', { class: 'band' });
const addBtn = el('button', { id: 'add', onclick: addMatrix, 'data-tip': 'Multiply by another matrix', 'aria-label': 'Multiply by another matrix' }, icon('Plus', 24));
const answerBar = el('div', { id: 'answerBar', class: 'tag' });
board.append(wires, bandRow, bandCol);

function leave(e) {
  e.classList.add('out');
  e.inert = true;
  for (const a of ['data-m', 'data-p', 'data-t', 'id']) e.removeAttribute(a);
  setTimeout(() => e.remove(), 220);
}
// Keeps DOM order = reading order without ever moving an existing (possibly focused) tile.
function arrange(parent, kids) {
  kids.forEach((kid, n) => { if (parent.children[n] !== kid) parent.insertBefore(kid, parent.children[n] || null); });
}

function inputTile(id, i, j) {
  const inp = el('input', { class: 'cell', autocomplete: 'off', spellcheck: false, autocapitalize: 'off', placeholder: '0', enterKeyHint: 'next' });
  const box = el('label', { class: 'tile in' }, inp, el('span', { class: 'val' }));
  const at = () => [mats.findIndex((m) => m.id === id), i, j];
  inp.addEventListener('input', () => {
    const [k] = at();
    if (k < 0) return;
    const v = clean(inp.value), shown = pretty(v);
    if (shown !== inp.value) {
      const pos = inp.selectionStart - (inp.value.length - shown.length);
      inp.value = shown;
      inp.setSelectionRange(pos, pos);
    }
    inp.classList.remove('all');
    typed(box, v, ...at());
  });
  inp.addEventListener('focus', () => { inp.select(); inp.classList.add('all'); lastCell = at(); });
  inp.addEventListener('blur', (e) => { drawPowers(inp); leaveCell(box, e); });
  inp.addEventListener('mousedown', (e) => {
    if (document.activeElement !== inp) { e.preventDefault(); inp.focus(); } else if (inp.view) clickPower(e, inp);
  });
  inp.addEventListener('keydown', (e) => onCellKey(e, inp, ...at()));
  inp.addEventListener('paste', (e) => {
    const rows = parseGrid(e.clipboardData.getData('text'));
    if (!rows || (rows.length === 1 && rows[0].length === 1)) return;  // one value: let the input handle it
    e.preventDefault();
    pasteGrid(...at(), rows);
  });
  box.mid = id;
  return box;
}

function typed(box, v, k, i, j) {
  if (typingIn !== box) { pushUndo(); typingIn = box; }
  mats[k].cells[i][j] = v;
  sync();
  suggest(document.activeElement);
}
function leaveCell(box, e) {
  suggest(null);
  if (box.contains(e.relatedTarget)) return;   // only moving between the two halves of a fraction
  typingIn = null;
  judge();
}

// ---- powers. A text field can't raise part of its text, so when there is a ^ the field's own text goes
// see-through and this draws it instead, cursor included. The field still does all the editing.
function mathText(v, caret = -1, sel = null) {
  if (!v.includes('^')) return [v];
  const { level, hidden, at, gaps } = powers(v), out = [];
  const up = (L) => (L ? ` up${Math.min(L, 2)}` : '');
  for (let q = 0; q <= v.length; q++) {
    if (q === caret) out.push(el('u', { class: `caret${up(at[q])}` }));
    if (gaps.has(q)) out.push(el('span', { class: `gap${up(gaps.get(q))}`, 'data-q': q }));
    if (q < v.length && !hidden[q]) out.push(el('span', { class: `ch${up(level[q])}${sel && q >= sel[0] && q < sel[1] ? ' sel' : ''}`, 'data-q': q }, v[q]));
  }
  return out;
}
function drawPowers(inp) {
  const v = inp.value, on = v.includes('^');
  if (!on) {
    if (inp.view) { inp.view.remove(); inp.view = null; inp.classList.remove('rich'); }
    return;
  }
  if (!inp.view) {
    inp.view = el('span', { class: 'ink', 'aria-hidden': 'true' });
    inp.after(inp.view);
    inp.classList.add('rich');
  }
  const s = inp.selectionStart, e = inp.selectionEnd, here = document.activeElement === inp;
  const caret = here && s === e ? s : -1, sel = here && s !== e && e - s < v.length ? [s, e] : null;
  const key = `${v}|${caret}|${sel}`;
  if (inp.view.key === key) return;
  inp.view.key = key;
  inp.view.replaceChildren(...mathText(v, caret, sel));
}
function rewrite(inp, v, pos) {
  inp.value = v;
  inp.setSelectionRange(pos, pos);
  inp.dispatchEvent(new Event('input'));
}
// ^ opens a raised box after what's there and puts the cursor in it.
function raise(inp) {
  const v = inp.value, all = v && inp.selectionStart === 0 && inp.selectionEnd === v.length, s = inp.selectionEnd;
  if (all) {
    const o = outside(clean(v)), base = o && (o.sum || o.slashes) ? `(${v})` : v;
    rewrite(inp, `${base}^()`, base.length + 2);
  } else if (v.startsWith('^(', s)) inp.setSelectionRange(s + 2, s + 2);
  else {
    const based = s > 0 && !/[+\-−*×/(^]/.test(v[s - 1]);
    rewrite(inp, `${v.slice(0, s)}^()${v.slice(s)}`, based ? s + 2 : s);   // nothing to raise yet: fill that in first
  }
}
// Keys that would otherwise land on, or break, the brackets we don't show.
function onPowerKey(e, inp) {
  if (e.key === '^') { e.preventDefault(); raise(inp); return true; }
  const v = inp.value, s = inp.selectionStart;
  if (!v.includes('^') || s !== inp.selectionEnd) return false;
  const go = (fn) => { e.preventDefault(); fn(); return true; };
  // With the base in, an empty box is the next stop for every key that means "next".
  const next = s > 0 && v.startsWith('^()', s) && !e.shiftKey && ['Tab', 'Enter', ' ', 'ArrowUp'].includes(e.key);
  if (next || (e.key === 'ArrowRight' && v.startsWith('^(', s))) return go(() => inp.setSelectionRange(s + 2, s + 2));
  if (e.key === 'ArrowLeft' && v.slice(0, s).endsWith('^(')) return go(() => inp.setSelectionRange(s - 2, s - 2));
  const { hidden } = powers(v);
  if (e.key === 'Delete' && hidden[s]) return go(() => {});
  if (e.key !== 'Backspace') return false;
  if (v.slice(0, s).endsWith('^(')) {   // backing out of the box puts what's in it back on the line
    const c = closing(v, s - 1), end = c < 0 ? v.length : c;
    return go(() => rewrite(inp, v.slice(0, s - 2) + v.slice(s, end) + v.slice(end + 1), s - 2));
  }
  if (v[s - 1] === ')' && hidden[s - 1]) {
    if (v.slice(0, s).endsWith('^()')) return go(() => rewrite(inp, v.slice(0, s - 3) + v.slice(s), s - 3));
    inp.setSelectionRange(s - 1, s - 1);   // step into the box; the key then deletes there as usual
  }
  return false;
}
// Clicking inside drawn text puts the cursor where it looks like it should go.
function clickPower(e, inp) {
  let best = null, near = Infinity;
  for (const c of inp.view.querySelectorAll('.gap')) {   // an empty box is small: anywhere near it counts, above all to its right
    const r = c.getBoundingClientRect();
    if (e.clientX > r.left - 5 && e.clientX < r.right + 14 && e.clientY > r.top - 14 && e.clientY < r.bottom + 14) { near = 0; best = +c.dataset.q; }
  }
  for (const c of inp.view.querySelectorAll('[data-q]')) {
    const r = c.getBoundingClientRect(), dy = (e.clientY - r.top - r.height / 2) * 0.6, q = +c.dataset.q;
    for (const [x, pos] of c.classList.contains('gap') ? [[r.left + r.width / 2, q]] : [[r.left, q], [r.right, q + 1]]) {
      const far = Math.hypot(e.clientX - x, dy);
      if (far < near) { near = far; best = pos; }
    }
  }
  e.preventDefault();
  if (best != null) inp.setSelectionRange(best, best);
}

// ---- autocomplete: "s" offers sin( ), Tab or a click takes it.
const WORDS = [['sin', 'sin(', ')'], ['cos', 'cos(', ')'], ['tan', 'tan(', ')'], ['sqrt', '√', ''], ['cbrt', 'cbrt(', ')'], ['pi', 'π', '']];
const hint = el('button', { id: 'hint', hidden: true, tabIndex: -1, onmousedown: (e) => e.preventDefault(), onclick: () => complete() });
document.body.append(hint);
let offer = null;   // { inp, from, text, close }
function suggest(inp) {
  offer = null;
  if (inp?.matches?.('.cell, .part') && inp.selectionStart === inp.selectionEnd) {
    const at = inp.selectionStart, typedSoFar = /[a-z]+$/.exec(inp.value.slice(0, at))?.[0];
    const word = typedSoFar && inp.value[at] !== '(' && WORDS.find(([w]) => w.startsWith(typedSoFar));
    if (word) offer = { inp, from: at - typedSoFar.length, text: word[1], close: word[2] };
  }
  hint.hidden = !offer;
  if (!offer) return;
  const label = offer.text + (offer.close ? ` ${offer.close}` : '');
  hint.setAttribute('aria-label', `Complete to ${label}`);
  hint.replaceChildren(label, el('kbd', {}, 'Tab'));
  const mine = offer;
  computePosition(inp.closest('.tile'), hint, { placement: 'bottom', strategy: 'fixed', middleware: [offset(7), flip(), shift({ padding: 8 })] })
    .then(({ x, y }) => { if (offer === mine) Object.assign(hint.style, { left: `${x}px`, top: `${y}px` }); });
}
function complete() {
  if (!offer) return;
  const { inp, from, text, close } = offer, v = inp.value;
  rewrite(inp, v.slice(0, from) + text + close + v.slice(inp.selectionEnd), from + text.length);
}
function onHintKey(e) {
  if (!offer || e.shiftKey || (e.key !== 'Tab' && e.key !== 'Escape')) return false;
  e.preventDefault();
  if (e.key === 'Tab') complete(); else suggest(null);
  return true;
}

// A fraction cell gets two fields, one over the other, on top of the normal one.
function halves(box) {
  if (box.frac) return box.frac;
  const main = box.firstChild;
  const make = (cls, label) => el('input', { class: `part ${cls}`, autocomplete: 'off', spellcheck: false, autocapitalize: 'off', 'aria-label': label, placeholder: ' ', tabIndex: -1 });
  const n = make('n', 'Numerator'), d = make('d', 'Denominator');
  const at = () => [mats.findIndex((m) => m.id === box.mid), +box.dataset.i, +box.dataset.j];
  for (const p of [n, d]) {
    p.addEventListener('input', () => {
      const shown = pretty(clean(p.value));
      if (shown !== p.value) {
        const pos = p.selectionStart - (p.value.length - shown.length);
        p.value = shown;
        p.setSelectionRange(pos, pos);
      }
      typed(box, joinFraction(clean(n.value), clean(d.value)), ...at());
    });
    p.addEventListener('focus', () => { p.select(); lastCell = at(); });
    p.addEventListener('blur', (e) => { drawPowers(p); leaveCell(box, e); });
    p.addEventListener('mousedown', (e) => { if (document.activeElement === p && p.view) clickPower(e, p); });
    p.addEventListener('keydown', (e) => onPartKey(e, box, p, ...at()));
  }
  box.frac = { n, d, el: el('span', { class: 'frac' }, el('span', { class: 'half' }, n), el('span', { class: 'half' }, d)) };
  main.after(box.frac.el);
  return box.frac;
}
const editing = (box) => box.frac && (document.activeElement === box.frac.n || document.activeElement === box.frac.d);
// Turns the cell into a fraction and puts the cursor in the given half.
function makeFraction(k, i, j, n, d, half) {
  const box = tiles.get(`m${mats[k].id}:${i}:${j}`), f = halves(box);
  box.classList.add('stack');
  box.firstChild.classList.add('all');   // otherwise the halves are hidden while the cursor is in the text
  f.n.value = pretty(n);
  f.d.value = pretty(d);
  f[half].focus();
  const v = joinFraction(n, d);
  if (mats[k].cells[i][j] !== v) typed(box, v, k, i, j);
}
function onPartKey(e, box, p, k, i, j) {
  if (k < 0 || e.ctrlKey || e.metaKey || e.altKey || onHintKey(e) || onPowerKey(e, p)) return;
  const { n, d } = box.frac, top = p === n, len = p.value.length;
  const all = p.selectionStart === 0 && p.selectionEnd === len;
  const go = (fn) => { e.preventDefault(); fn(); };
  switch (e.key) {
    case 'Enter': case 'Tab': case ' ': case ',': case ';':
      return go(() => {
        if (e.shiftKey) { if (top) step(k, i, j, -1); else n.focus(); }
        else if (top) d.focus();
        else if (!step(k, i, j, 1) && e.key === 'Enter') commit();
      });
    case '/': return go(() => { if (top) d.focus(); });
    case 'ArrowDown': return go(() => (top ? d.focus() : moveFocus(box, e.key)));
    case 'ArrowUp': return go(() => (top ? moveFocus(box, e.key) : n.focus()));
    case 'ArrowLeft': if (all || p.selectionEnd === 0) go(() => moveFocus(box, e.key)); return;
    case 'ArrowRight': if (all || p.selectionStart === len) go(() => moveFocus(box, e.key)); return;
    case 'Backspace':
      if (len) return;
      return go(() => {   // backing out of an empty half leaves the other one as a plain value
        const rest = clean((top ? d : n).value);
        focusCell(k, i, j);
        typed(box, rest, k, i, j);
        const inp = box.firstChild, pos = top ? 0 : inp.value.length;
        inp.setSelectionRange(pos, pos);
      });
    case 'Escape': return go(() => focusCell(k, i, j));
  }
  if (e.key.length === 1 && !ALLOWED_KEY.test(e.key)) { e.preventDefault(); nudge(box); }
}

function answerTile(s, i, j) {
  const t = el('button', { class: 'tile ans', tabIndex: -1 }, el('span', { class: 'num' }));
  t.addEventListener('mouseenter', () => inspect(s, i, j));
  t.addEventListener('mouseleave', () => uninspect());
  t.addEventListener('focus', () => inspect(s, i, j));
  t.addEventListener('blur', () => uninspect());
  t.addEventListener('click', () => { if (!t.dataset.d || dragged) return; copyText(t.dataset.copy); });
  t.addEventListener('keydown', (e) => {
    if (e.key.startsWith('Arrow')) { e.preventDefault(); moveFocus(t, e.key); }
    if (e.key === 'Escape') t.blur();
  });
  t.addEventListener('pointerdown', (e) => { if (s === mats.length - 1) startDrag(e); });
  return t;
}

let rolling = true;   // off when there are hundreds of answers on screen
// Digits roll between values; fractions are stacked; anything too long for a tile falls back to short text.
function showNumber(t, c) {
  const span = t.firstChild;
  if (!c) {
    if (t.dataset.d != null) { delete t.dataset.d; delete t.dataset.f; delete t.dataset.copy; t.key = ''; span.textContent = ''; }
    return;
  }
  const p = present(c), roll = rolling && !p.stack && p.d.replace(/^-?0?/, '').length <= 14 && p.text === grouped(p.d);
  const key = `${p.text}|${roll}|${settings.group}`;
  t.dataset.f = c.f;
  if (t.key === key) return;
  t.key = key;
  t.dataset.d = p.d;
  t.dataset.copy = p.copy;
  if (p.stack) { span.replaceChildren(el('span', { class: 'frac' }, el('b', {}, p.stack.n), el('b', {}, p.stack.d))); return; }
  if (!roll) { span.textContent = p.text; return; }
  let flow = span.querySelector('number-flow');
  if (!flow) {
    flow = document.createElement('number-flow');
    flow.locales = 'en-US';
    flow.spinTiming = { duration: 520, easing: 'cubic-bezier(.2,.9,.25,1)' };
    flow.transformTiming = flow.spinTiming;
    flow.opacityTiming = { duration: 220, easing: 'ease-out' };
    span.replaceChildren(flow);
  }
  flow.format = { maximumFractionDigits: settings.places, useGrouping: settings.group };
  flow.numberPrefix = p.d.startsWith('-') ? '−' : '';
  flow.update(Math.abs(Number(p.d)));
}
function grouped(d) {
  const [whole, part] = d.replace('-', '−').split('.');
  const w = settings.group ? whole.replace(/\B(?=(\d{3})+$)/g, ',') : whole;
  return part ? `${w}.${part}` : w;
}
function shorten(d) {   // more than nine digits before the point: 1.22e17
  return d.replace('-', '').split('.')[0].length <= 9 ? grouped(d) : Number(d).toExponential(2).replace('e+', 'e').replace('-', '−');
}

// ------------------------------------------------------------------ layout

const RAISED = [1, 0.62, 0.46];   // size of text on the line, in a power, in a power of a power (as in style.css)
const pen = document.createElement('canvas').getContext('2d');
const widths = new Map();
function em(s) {  // text width in em
  let w = widths.get(s);
  if (w == null && s.includes('^')) {
    const p = powers(s);
    w = [...s].reduce((sum, c, q) => sum + (p.hidden[q] ? 0 : em(c) * RAISED[Math.min(p.level[q], 2)]), 0);
    for (const L of p.gaps.values()) w += 0.6 * RAISED[Math.min(L, 2)];
    widths.set(s, w);
  }
  if (w == null) {
    pen.font = '600 100px "Familjen Grotesk", "Segoe UI", system-ui, sans-serif';
    w = pen.measureText(s).width / 100;
    if (widths.size > 4000) widths.clear();
    widths.set(s, w);
  }
  return w;
}
document.fonts.ready.then(() => { widths.clear(); layout(); });

// Width of a cell's content, in em. A stacked fraction is as wide as its wider half, set smaller.
const HALF = 0.7;
const wide = (x) => (typeof x === 'string' ? em(x) : (Math.max(em(x.n), em(x.d)) + 0.35) * HALF);
const cellLook = (v) => { const f = splitFraction(v); return f ? { n: pretty(f.n), d: pretty(f.d) } : pretty(v); };

const GAP = 3;
let cellAt = new Map();   // "gx,gy" -> tile, for arrow keys
let geo = null;

function place(e, x, y, w, h) {
  e.style.translate = `${x}px ${y}px`;
  if (w != null) e.style.width = `${w}px`;
  if (h != null) e.style.height = `${h}px`;
}

function layout() {
  const n = mats.length;
  const D = dims();
  const topRows = Math.max(...mats.slice(1).map((m) => m.rows));
  const totalCols = mats.reduce((s, m) => s + m.cols, 0), totalRows = topRows + mats[0].rows;
  const box = { w: stage.clientWidth, h: stage.clientHeight };
  const tight = box.w < 620;
  const long = n > 6;                                 // pack long chains closer so they fit
  const low = box.h < 340;                            // a phone on its side
  const lane = tight || long || low ? 22 : 36;          // gap between matrices
  const label = low ? 38 : 44;                        // letters above and below
  const addW = n < MAXM ? (tight ? 40 : 56) : 0, addGap = addW ? (tight ? 10 : 14) : 0;
  const pad = tight ? 14 : long ? 18 : 32;
  const availW = box.w - pad * 2 - lane * (n - 1), least = leastBar(n);
  const availH = box.h - label * 2 - lane - 8;
  // The last column also has to hold the + button and the answer's line below it.
  let w = clamp(Math.min((availW - addW - addGap) / totalCols, (availW - least) / (totalCols - mats[n - 1].cols)), tight ? 34 : long ? 32 : 46, 118), h = clamp(availH / totalRows, 34, 118);
  w = Math.min(w, h * 1.35);
  h = Math.min(h, w);

  // Columns widen for long expressions; the answers below share the width.
  const steps = answers && answers.steps;
  rolling = D[0] * (totalCols - mats[0].cols) <= 160;
  const colW = mats.map((m, k) => Array.from({ length: m.cols }, (_, j) => {
    const fs = clamp(h * 0.34, tight ? 12 : 14, 20), air = tight || long ? 12 : 22;
    let need = 0;
    for (const r of m.cells) need = Math.max(need, wide(cellLook(r[j])) * fs + air);
    const st = k && steps && steps[k - 1];
    if (st && j < st.cols) for (let i = 0; i < st.rows; i++) need = Math.max(need, wide(present(st.cells[i * st.cols + j]).wide) * fs + air);
    return clamp(need, Math.max(w, m.cols === 1 ? 78 - lane : 0), Math.max(w, 190));   // a single column still fits its letter and buttons
  }));
  const matW = colW.map((c) => c.reduce((a, b) => a + b, 0));

  const tail = Math.max(addGap + addW, least - matW[n - 1]);
  const contentW = matW.reduce((a, b) => a + b, 0) + lane * (n - 1) + tail;
  const W = Math.max(box.w, contentW + pad * 2);
  const brief = matW.some((mw) => mw + lane < 128);   // no room to spell sizes out
  drawAnswerBar(matW[n - 1] + tail);
  const contentH = label * 2 + totalRows * h + lane;
  const H = Math.max(box.h, contentH + 8);
  board.style.width = `${W}px`;
  board.style.height = `${H}px`;
  const x0 = (W - contentW) / 2, y0 = (H - contentH) / 2 + label;
  const yTop = y0 + topRows * h;          // bottom edge of the upper row of matrices
  const yBot = yTop + lane;               // top edge of the lower row
  const X = [];
  matW.reduce((x, mw, k) => { X[k] = x; return x + mw + lane; }, x0);
  const colX = colW.map((c, k) => { let x = X[k]; return c.map((cw) => { const at = x; x += cw; return at; }); });
  geo = { X, matW, colX, colW, h, yTop, yBot, lane, D };

  const base = Math.min(h * 0.42, 46);
  const seen = new Set(), seenGroups = new Set();
  const order = [];
  cellAt = new Map();
  const R = Math.min(22, h * 0.3), r = Math.min(6, h * 0.1);
  let gx0 = 0;

  // One matrix worth of tiles, input or answer.
  function slab(key, attrs, rows, cols, y, k, make, fill, fit) {
    let g = groups.get(key);
    if (!g) { g = el('div', { class: 'group', role: 'group' }); groups.set(key, g); board.append(g); }
    seenGroups.add(key);
    order.push(g);
    g.setAttribute('aria-label', attrs.label);
    g.dataset.tone = attrs.tone;
    const kids = [], fits = [], stack = [];
    for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) {
      const tk = `${key}:${i}:${j}`;
      let t = tiles.get(tk);
      if (!t) { t = make(i, j); t.style.setProperty('--n', i + j); tiles.set(tk, t); }
      seen.add(tk);
      const cw = colW[k][j];
      place(t, colX[k][j] + GAP / 2, y + i * h + GAP / 2, cw - GAP, h - GAP);
      const c = (a, b) => (a && b ? R : r);
      t.style.borderRadius = `${c(!i, !j)}px ${c(!i, j === cols - 1)}px ${c(i === rows - 1, j === cols - 1)}px ${c(i === rows - 1, !j)}px`;
      cellAt.set(`${gx0 + j},${(y === yBot ? topRows : topRows - rows) + i}`, t);
      fill(t, i, j);
      const look = fit(i, j);
      fits.push((cw - GAP - 16) / Math.max(0.5, wide(look)));
      stack.push(typeof look !== 'string');
      kids.push(t);
    }
    const shared = Math.max(base * 0.62, Math.min(base, ...fits));  // one size per matrix, unless a cell is really long
    kids.forEach((t, q) => { 
      const size = Math.max(11, Math.min(shared, fits[q]));
      t.style.fontSize = `${stack[q] ? Math.max(9.5, Math.min(size * HALF, (h - GAP - 8) / 2.4)) : size}px`;
    });
    arrange(g, kids);
  }

  mats.forEach((m, k) => {
    const name = NAMES[k];
    slab(`m${m.id}`, { tone: tone(k), label: `Matrix ${name}, ${m.rows} by ${m.cols}` }, m.rows, m.cols, k ? yTop - m.rows * h : yBot, k,
      (i, j) => inputTile(m.id, i, j),
      (t, i, j) => {
        const inp = t.firstChild, v = m.cells[i][j];
        t.dataset.m = name; t.dataset.i = i; t.dataset.j = j;
        inp.setAttribute('aria-label', `${name} row ${i + 1} column ${j + 1}`);
        inp.dataset.v = v;
        if (inp.value !== pretty(v)) inp.value = pretty(v);
        const same = editing(t) && joinFraction(clean(t.frac.n.value), clean(t.frac.d.value)) === v;
        const fr = same ? { n: clean(t.frac.n.value), d: clean(t.frac.d.value) } : splitFraction(v);
        if (fr) {
          const f = halves(t);
          if (!same) { f.n.value = pretty(fr.n); f.d.value = pretty(fr.d); }
          f.el.style.width = `${Math.max(em(f.n.value), em(f.d.value), 0.6) + 0.5}em`;
        } else if (editing(t)) inp.focus();
        t.classList.toggle('stack', !!fr);
        drawPowers(inp);
        if (fr) { drawPowers(t.frac.n); drawPowers(t.frac.d); }
        const n3 = cellValue(v);
        t.classList.toggle('empty', v === '');
        if (n3 !== null) t.classList.remove('bad');
        t.lastChild.textContent = n3 === null || v === '' || fr || PLAIN3.test(v) || h < 58 ? '' : pretty(fmt(n3, Math.min(settings.places, 5)));
        t.title = n3 !== null && v !== '' && !PLAIN3.test(v) ? pretty(fmt(n3, settings.places)) : '';
      },
      (i, j) => cellLook(m.cells[i][j]));
    if (k) {
      const st = steps && steps[k - 1];
      const fits = st && st.rows === D[0] && st.cols === m.cols;
      slab(`p${k}`, { tone: k === n - 1 ? 'green' : 'mid', label: k === n - 1 ? 'Answer' : `${NAMES.slice(0, k + 1).join(' times ')}` },
        D[0], m.cols, yBot, k,
        (i, j) => answerTile(k, i, j),
        (t, i, j) => {
          const c = fits ? st.cells[i * st.cols + j] : null;
          t.dataset.p = k; t.dataset.i = i; t.dataset.j = j;
          showNumber(t, c);
          t.setAttribute('aria-label', `Row ${i + 1} column ${j + 1}${c ? `: ${present(c).text}` : ''}`);
        },
        (i, j) => (fits ? present(st.cells[i * st.cols + j]).wide : ''));
    }
    gx0 += m.cols;
  });
  for (const [k, t] of tiles) if (!seen.has(k)) { tiles.delete(k); leave(t); }
  for (const [k, g] of groups) if (!seenGroups.has(k)) { groups.delete(k); leave(g); }

  // Letters, answer actions, add button
  board.classList.toggle('brief', brief);
  mats.forEach((m, k) => place(tag(m, k), X[k], k ? yTop - m.rows * h - label + 4 : yBot + D[0] * h + 6));
  for (const [id, t] of tags) if (!mats.some((m) => m.id === id)) { tags.delete(id); leave(t); }
  const under = yBot + D[0] * h + 6;
  for (let k = 1; k < n - 1; k++) place(title(k, matW[k] + lane - 14), X[k], under);
  for (const [k, t] of titles) if (k >= n - 1) { titles.delete(k); leave(t); }
  place(answerBar, X[n - 1], under);
  addBtn.hidden = !addW;
  addBtn.dataset.tone = tone(n);
  if (addW) place(addBtn, X[n - 1] + matW[n - 1] + addGap, yTop - D[n - 1] * h + GAP / 2, addW, D[n - 1] * h - GAP);

  drawWires();
  showJump();
  arrange(board, [wires, bandRow, bandCol, ...order, ...[...tags.values()], ...titles.values(), addBtn, answerBar]);
}

// Long chains can run off the right edge: a green arrow says the answer is over there.
const jump = el('button', { id: 'jump', hidden: true, 'data-tip': 'Go to answer', 'aria-label': 'Go to answer' }, icon('ArrowRight', 22));
document.body.append(jump);
jump.addEventListener('click', () => stage.scrollTo({ left: stage.scrollWidth, behavior: calm.matches ? 'auto' : 'smooth' }));
function showJump() {
  const { X, colW, h, yBot, D } = geo, n = mats.length - 1;
  jump.hidden = X[n] + colW[n][0] <= stage.scrollLeft + stage.clientWidth;
  if (!jump.hidden) jump.style.top = `${stage.offsetTop + yBot + (D[0] * h) / 2 - stage.scrollTop}px`;
}
stage.addEventListener('wheel', (e) => {   // a plain wheel scrolls sideways when there is nothing below
  if (e.shiftKey || e.ctrlKey || e.deltaX || stage.scrollHeight > stage.clientHeight || stage.scrollWidth <= stage.clientWidth) return;
  e.preventDefault();
  stage.scrollLeft += e.deltaY;
}, { passive: false });

// Each column of A meets one row of B. The wires in the empty corner show which.
function drawWires() {
  const { X, matW, colX, colW, h, yTop, yBot, D } = geo;
  const paths = [...wires.querySelectorAll('path')];
  const g = wires.querySelector('linearGradient');
  const ends = { x1: X[0], y1: yBot, x2: X[0] + matW[0] + 40, y2: yTop - D[1] * h };
  for (const [k, v] of Object.entries(ends)) g.setAttribute(k, v);
  for (let q = 0; q < Math.max(D[1], paths.length); q++) {
    if (q >= D[1]) { paths[q].remove(); continue; }
    let p = paths[q];
    if (!p) { p = document.createElementNS(NSVG, 'path'); p.setAttribute('pathLength', 1); p.style.setProperty('--n', q); wires.append(p); }
    const x = colX[0][q] + colW[0][q] / 2, y = yTop - (D[1] - q - 0.5) * h, turn = Math.min(h, colW[0][q]) * 0.42;
    const d = `M${x} ${yBot - 8} L${x} ${y + turn} Q${x} ${y} ${x + turn} ${y} L${X[1] - 8} ${y}`;
    p.setAttribute('d', d);
    p.style.d = `path("${d}")`;
  }
}

// What each green block is: "A × B", "A × B × C" ... Shortened only where there is no room.
const titles = new Map();
const product = (k) => NAMES.slice(0, k + 1).join(' × ');
const titleW = (s) => em(s) * 16 + 12;
const titleText = (k, room) => [product(k), `A × … × ${NAMES[k]}`, `A … ${NAMES[k]}`].find((s) => titleW(s) <= room) || `… ${NAMES[k]}`;
const spelled = (text) => text.split(/( × )/).map((s) => (s === ' × ' ? el('i', {}, s) : s));
function title(k, room) {
  let t = titles.get(k);
  if (!t) { t = el('div', { class: 'tag title', 'aria-hidden': 'true' }); titles.set(k, t); }
  const text = titleText(k, room);
  t.dataset.t = k;
  t.title = text === product(k) ? '' : product(k);
  if (t.textContent !== text) t.replaceChildren(...spelled(text));
  return t;
}

const tags = new Map();
function tag(m, k) {
  let t = tags.get(m.id);
  if (!t) {
    const at = () => mats.findIndex((x) => x.id === m.id);
    const size = el('button', { class: 'size', 'aria-haspopup': 'dialog', 'data-tip': 'Size', onclick: () => openSize(size, at()) },
      el('b'), el('span'), icon('ChevronDown', 16));
    const edit = el('button', { class: 'ib small edit', 'aria-haspopup': 'menu', 'data-tip': 'Actions', onclick: () => openMenu(edit, at()) }, icon('Ellipsis', 18));
    t = el('div', { class: 'tag name' }, size, edit);
    tags.set(m.id, t);
  }
  const [size, edit] = t.children;
  size.children[0].textContent = NAMES[k];
  size.children[1].textContent = `${m.rows} × ${m.cols}`;
  size.setAttribute('aria-label', `Size of ${NAMES[k]}, ${m.rows} by ${m.cols}`);
  edit.setAttribute('aria-label', `Actions for ${NAMES[k]}`);
  t.dataset.m = NAMES[k];
  return t;
}

const chip = (k, onclick) => el('button', { class: 'chip', 'data-tone': tone(k), onclick, 'data-tip': `Use as ${NAMES[k]}`, 'aria-label': `Use as ${NAMES[k]}` }, NAMES[k]);

// The final answer's line sits under the answer and never leaves its column: the product is shortened when it
// doesn't fit. Widths come from the text, so typing never forces a reflow.
const barTools = () => 42 + em('Use as') * 15 + 34;   // copy, use as
const shortest = (n) => (n < 4 ? product(n - 1) : `A × … × ${NAMES[n - 1]}`);
const leastBar = (n) => titleW(shortest(n)) + barTools();
let barKey = '';
function drawAnswerBar(room) {
  const n = mats.length, whole = product(n - 1);
  const text = titleW(whole) + barTools() <= room ? whole : shortest(n);
  if (barKey !== text) {
    barKey = text;
    if (pop && answerBar.contains(pop.anchor)) closePop();
    answerBar.replaceChildren(
      el('div', { class: 'title', title: text === whole ? '' : whole }, ...spelled(text)),
      el('button', { class: 'ib small', id: 'copyAnswer', 'data-tip': 'Copy answer', 'aria-label': 'Copy answer', onclick: () => copyText(toText(final())) }, icon('Copy', 18)),
      useButton());
  }
  for (const b of answerBar.querySelectorAll('button')) b.disabled = !answers;
}
// One letter per matrix. Pointing at one lights up the matrix it would replace.
function targets(done) {
  return mats.map((m, k) => {
    const light = (on) => groups.get(`m${m.id}`)?.classList.toggle('drop', on);
    const c = chip(k, () => { light(false); done(); useAs(k, final()); });
    for (const e of ['pointerenter', 'focus']) c.addEventListener(e, () => light(true));
    for (const e of ['pointerleave', 'blur']) c.addEventListener(e, () => light(false));
    return c;
  });
}
function useButton() {   // opens on hover; a click keeps it open
  let timer, peeking = false;
  const mine = () => pop?.anchor === b;
  const show = (peek, byKey) => {
    peeking = peek;
    const box = el('div', { class: 'uses', role: 'dialog', 'aria-label': 'Use answer as' }, ...targets(() => closePop(!peeking)));
    for (const c of box.children) delete c.dataset.tip;
    box.style.setProperty('--cols', mats.length > 6 ? Math.ceil(mats.length / 2) : mats.length);
    box.addEventListener('pointerenter', () => clearTimeout(timer));
    box.addEventListener('pointerleave', leaving);
    openPop(b, box, 'bottom-end', !!byKey);   // only the keyboard needs a letter picked out
  };
  const leaving = (e) => {
    clearTimeout(timer);
    if (peeking && e.pointerType === 'mouse') timer = setTimeout(() => { if (peeking && mine()) closePop(); }, 220);
  };
  const b = el('button', { class: 'use', 'aria-haspopup': 'dialog', 'aria-expanded': 'false', onclick: (e) => {
    clearTimeout(timer);
    if (mine() && peeking) peeking = false; else show(false, !e.detail);
  } }, 'Use as', icon('ChevronDown', 16));
  b.addEventListener('pointerenter', (e) => {
    clearTimeout(timer);
    if (e.pointerType === 'mouse' && !e.buttons && !pop && !b.disabled) timer = setTimeout(() => { if (!pop) show(true); }, 90);
  });
  b.addEventListener('pointerleave', leaving);
  return b;
}

// ------------------------------------------------------------------ keyboard

let lastCell = [0, 0, 0];
const inputAt = (k, i, j) => mats[k] && tiles.get(`m${mats[k].id}:${i}:${j}`)?.firstChild;
function focusCell(k, i, j) {
  const inp = inputAt(k, i, j);
  if (inp) { inp.focus(); inp.select(); }
  return !!inp;
}
function step(k, i, j, dir) {   // next / previous cell, running A -> B -> C
  const m = mats[k];
  const at = i * m.cols + j + dir;
  if (at >= 0 && at < m.rows * m.cols) return focusCell(k, Math.floor(at / m.cols), at % m.cols);
  const to = mats[k + dir];
  return to ? (dir > 0 ? focusCell(k + 1, 0, 0) : focusCell(k - 1, to.rows - 1, to.cols - 1)) : false;
}
const ARROWS = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
function moveFocus(t, key) {   // arrows follow the picture, into the answer and back
  let from;
  for (const [pos, x] of cellAt) if (x === t) from = pos.split(',').map(Number);
  if (!from) return;
  const [dx, dy] = ARROWS[key];
  let next = cellAt.get(`${from[0] + dx},${from[1] + dy}`);
  if (!next && t.dataset.m === 'A' && key === 'ArrowUp') next = tiles.get(`m${mats[1].id}:${t.dataset.j}:0`);
  if (!next && t.dataset.m === 'B' && key === 'ArrowLeft') next = tiles.get(`m${mats[0].id}:0:${t.dataset.i}`);
  (next?.querySelector('input') || next)?.focus();
}

function onCellKey(e, inp, k, i, j) {
  if (k < 0 || e.ctrlKey || e.metaKey || e.altKey || onHintKey(e) || onPowerKey(e, inp)) return;
  const s = inp.selectionStart, en = inp.selectionEnd, len = inp.value.length;
  const all = s === 0 && en === len;
  const go = (fn) => { e.preventDefault(); fn(); };
  switch (e.key) {
    case 'Enter': return go(() => { if (!step(k, i, j, e.shiftKey ? -1 : 1) && !e.shiftKey) commit(); });
    case 'Tab': if (step(k, i, j, e.shiftKey ? -1 : 1)) e.preventDefault(); return;
    case ' ': case ',': case ';': return go(() => step(k, i, j, 1));
    case 'ArrowUp': case 'ArrowDown': return go(() => moveFocus(inp.parentNode, e.key));
    case 'ArrowLeft': if (all || en === 0) go(() => moveFocus(inp.parentNode, e.key)); return;
    case 'ArrowRight': if (all || s === len) go(() => moveFocus(inp.parentNode, e.key)); return;
    case 'Backspace': if (!len) go(() => step(k, i, j, -1)); return;
    case 'Escape': inp.blur(); return;
    case '/': {   // typing 1/ carries on in the bottom half of a fraction
      const v = clean(inp.value);
      if (all) return go(() => makeFraction(k, i, j, '', '', 'n'));
      if (s === len && canBeTop(v)) go(() => makeFraction(k, i, j, v, '', 'd'));
      return;
    }
  }
  if (e.key.length === 1 && !ALLOWED_KEY.test(e.key)) { e.preventDefault(); nudge(inp.parentNode); }
}
function nudge(box) { if (!calm.matches) animate(box, { x: [0, -4, 4, 0] }, { duration: 0.18 }); }
const canBeTop = (v) => cellValue(v) !== null && v !== '' && !outside(v)?.sum && !outside(v)?.slashes;

document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented) return;
  const key = e.key.toLowerCase();
  if (e.ctrlKey || e.metaKey) {
    if (key === 'enter') { e.preventDefault(); commit(); }
    else if (key === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if (key === 'y') { e.preventDefault(); redo(); }
    return;
  }
  if (e.altKey) {
    const k = NAMES.indexOf(e.key.toUpperCase());
    if (k >= 0 && k < mats.length) { e.preventDefault(); useAs(k, final()); }
    else if (key === 'z') { e.preventDefault(); undo(); }
    return;
  }
  if (e.key === '?' && !(e.target instanceof HTMLInputElement)) openKeys();
});

// The dock inserts at the cursor. A selection gets wrapped (30 -> sin(30)).
function insert(text, close = '') {
  let inp = document.activeElement;
  if (!inp?.matches('.cell, .part')) {
    inp = inputAt(...lastCell) || inputAt(0, 0, 0);
    inp.focus();
    inp.setSelectionRange(inp.value.length, inp.value.length);
  }
  if (text === '^') { raise(inp); return; }
  const s = inp.selectionStart, e = inp.selectionEnd, inner = inp.value.slice(s, e);
  const wraps = close || text === '√';
  inp.value = inp.value.slice(0, s) + (wraps ? text + inner : inner + text) + close + inp.value.slice(e);
  const at = s + text.length + inner.length + (inner ? close.length : 0);
  inp.setSelectionRange(at, at);
  inp.dispatchEvent(new Event('input'));
}
// The fraction key: what's in the cell becomes the top; an empty cell starts at the top.
$('#frac').append(drawn('<rect x="8" y="2.5" width="8" height="6" rx="1.5"/><path d="M4 12h16"/><rect x="8" y="15.5" width="8" height="6" rx="1.5"/>'));
$('#frac').addEventListener('click', () => {
  const now = document.activeElement;
  if (now?.classList.contains('part')) { now.closest('.tile').frac[now.classList.contains('n') ? 'd' : 'n'].focus(); return; }
  const at = inputAt(...lastCell) ? lastCell : [0, 0, 0], v = mats[at[0]].cells[at[1]][at[2]], f = splitFraction(v);
  if (f) makeFraction(...at, f.n, f.d, 'n');
  else if (cellValue(v) === null) insert('/');
  else makeFraction(...at, v, '', v ? 'd' : 'n');
});
for (const b of document.querySelectorAll('#dock button')) {
  b.type = 'button';
  b.addEventListener('mousedown', (e) => e.preventDefault());  // keep focus in the cell
  if (b.dataset.ins) b.addEventListener('click', () => insert(b.dataset.ins, b.dataset.close));
}
function showAngle(a) {
  angle = a;
  store.set('mm.angle', a);
  $('#angle').dataset.on = a;
  $('#angle').setAttribute('aria-label', a === 'deg' ? 'Angles in degrees' : 'Angles in radians');
}
$('#angle').addEventListener('click', () => { pushUndo(); showAngle(angle === 'deg' ? 'rad' : 'deg'); sync(); });

// ------------------------------------------------------------------ compute

let timer = 0, judgeTimer = 0, saveTimer = 0, request = 0, online = true;

function sync() {   // call after any change to `mats` or `angle`
  store.set('mm.chain', { mats: mats.map(({ rows, cols, cells }) => ({ rows, cols, cells })) });
  uninspect(true);
  layout();
  $('#undo').disabled = !undoStack.length;
  $('#redo').disabled = !redoStack.length;
  clearTimeout(timer);
  clearTimeout(judgeTimer);
  clearTimeout(saveTimer);
  timer = setTimeout(compute, 25);
}

function firstInvalid() {
  for (let k = 0; k < mats.length; k++) for (let i = 0; i < mats[k].rows; i++) for (let j = 0; j < mats[k].cols; j++) {
    if (cellValue(mats[k].cells[i][j]) === null) return [k, i, j];
  }
  return null;
}
const wire = (m) => `${m.rows} ${m.cols}\n${m.cells.map((r) => r.map(norm).join(' ')).join('\n')}`;

async function compute() {
  clearTimeout(timer);
  const my = ++request;
  if (firstInvalid()) {
    // Half-typed input like "sin(" isn't a mistake yet: fade the answer, complain only after a pause.
    answers = null;
    board.classList.add('stale');
    judgeTimer = setTimeout(judge, 700);
    layout();
    return null;
  }
  const ms = cloneAll(mats), ang = angle;
  let replies;
  try {
    replies = await Promise.all(ms.slice(1).map(async (_, s) => {
      const r = await fetch(`${API}/api/multiply${ang === 'deg' ? '?angle=deg' : ''}`,
        { method: 'POST', body: ms.slice(0, s + 2).map(wire).join('\n') });
      return r.json();
    }));
  } catch {
    if (my === request) goOffline();
    return null;
  }
  if (my !== request) return null;  // superseded by a newer edit
  online = true;
  const bad = replies.find((r) => !r.ok);
  if (bad) {
    answers = null;
    board.classList.add('stale');
    layout();
    const k = NAMES.indexOf(bad.matrix);
    if (k >= 0) flag([k, Math.floor(bad.index / mats[k].cols), bad.index % mats[k].cols]);
    else note(bad.error);
    return null;
  }
  note('');
  board.classList.remove('stale');
  answers = { steps: replies, mats: ms, angle: ang };
  layout();
  saveTimer = setTimeout(() => remember(true), 2500);   // settled: keep it in History
  return answers;
}
function flag([k, i, j]) {
  if (offer) return;   // half a word with a completion on offer isn't a mistake
  const v = mats[k].cells[i][j], f = splitFraction(v), box = tiles.get(`m${mats[k].id}:${i}:${j}`);
  const half = f && (!f.n || !f.d), power = /\^\(\)|(?:^|[+\-*/(])\^|\^$/.test(v), unfinished = half || power;
  if (box && !(unfinished && box.contains(document.activeElement))) box.classList.add('bad');   // no red while you're still filling it in
  note(half ? 'Fill in both parts of the fraction' : power ? 'Fill in the power' : `${pretty(v)} has no value`);
}
function judge() {
  clearTimeout(judgeTimer);
  const bad = firstInvalid();
  if (bad) flag(bad);
}
function goOffline() {
  online = false;
  answers = null;
  board.classList.add('stale');
  note('The engine isn’t running. Start run.bat.');
  layout();
  setTimeout(() => { if (!online) compute(); }, 2000);
}
function note(text) {
  if ($('#note').textContent !== text) $('#note').textContent = text;
}

let noteTimer = 0;
function brieflyNote(text, ms = 3000) {
  note(text);
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => { if ($('#note').textContent === text) note(''); }, ms);
}

async function commit() {   // Enter on the last cell, Ctrl+Enter
  if (!(await compute())) { judge(); return; }
  remember();
  if (calm.matches) return;
  const t = [...document.querySelectorAll(`.ans[data-p="${mats.length - 1}"]`)];
  animate(t, { scale: [1, 1.07, 1] }, { duration: 0.4, delay: stagger(0.025) });
}

// ------------------------------------------------------------------ inspecting an answer

let calmDown = 0, inspecting = null;
const readout = $('#readout');

function inspect(s, i, j) {
  if (!answers || s > answers.steps.length || dragged) return;
  clearTimeout(calmDown);
  const st = answers.steps[s - 1], c = st.cells[i * st.cols + j];
  if (!c) return;
  const key = `${s},${i},${j}`;
  if (inspecting === key) return;
  inspecting = key;
  const left = s === 1 ? null : answers.steps[s - 2];
  const len = answers.mats[s].rows;
  const lit = new Set([tiles.get(`p${s}:${i}:${j}`)]);
  const pairs = [];
  for (let q = 0; q < len; q++) {
    const l = tiles.get(left ? `p${s - 1}:${i}:${q}` : `m${mats[0].id}:${i}:${q}`), r = tiles.get(`m${mats[s].id}:${q}:${j}`);
    lit.add(l); lit.add(r);
    const lv = left ? present(left.cells[i * left.cols + q]).text : norm(answers.mats[0].cells[i][q]);
    pairs.push([lv, norm(answers.mats[s].cells[q][j])]);
  }
  for (const t of tiles.values()) t.classList.toggle('dim', !lit.has(t));
  board.classList.add('inspect');
  wires.classList.toggle('on', s === 1);
  bandRow.dataset.tone = s > 1 ? 'mid' : 'blue';
  bandCol.dataset.tone = tone(s);
  const p = present(c);

  const { X, matW, colX, colW, h, yTop, yBot } = geo;
  const x1 = X[s - 1] + matW[s - 1], tx = colX[s][j], ty = yBot + i * h;
  place(bandRow, x1 - 12, ty + h * 0.2, tx - x1 + 24, h * 0.6);
  place(bandCol, tx + colW[s][j] * 0.2, yTop - 12, colW[s][j] * 0.6, ty - yTop + 24);

  readout.replaceChildren(
    ...pairs.flatMap(([a, b], q) => [q ? el('i', {}, '+') : null,
      el('span', { class: 'pair' }, el('b', { 'data-tone': s === 1 ? 'blue' : 'green' }, el('span', {}, ...mathText(pretty(a)))), el('b', { 'data-tone': tone(s) }, el('span', {}, ...mathText(pretty(b)))))]).filter(Boolean),
    el('i', {}, '='), el('b', { 'data-tone': 'green', class: 'total' }, p.stack ? p.text : grouped(p.d)),
    p.stack ? el('span', { class: 'full' }, grouped(p.d)) : p.exact ? '' : el('span', { class: 'full' }, pretty(c.f)));
  document.body.classList.add('reading');
}
function uninspect(now) {
  clearTimeout(calmDown);
  const done = () => {
    if (!inspecting) return;
    inspecting = null;
    for (const t of tiles.values()) t.classList.remove('dim');
    board.classList.remove('inspect');
    wires.classList.remove('on');
    document.body.classList.remove('reading');
  };
  if (now === true) done(); else calmDown = setTimeout(done, 90);
}

// ------------------------------------------------------------------ drag the answer onto a matrix

let dragged = null;
function startDrag(e) {
  if (e.button || e.pointerType === 'touch' || !answers) return;
  const g = groups.get(`p${mats.length - 1}`);
  const x0 = e.clientX, y0 = e.clientY;
  let target = null;
  const move = (ev) => {
    const dx = ev.clientX - x0, dy = ev.clientY - y0;
    if (!dragged) {
      if (Math.hypot(dx, dy) < 7) return;
      uninspect(true);
      dragged = g;
      board.classList.add('dragging');
      g.classList.add('lift');
    }
    g.style.translate = `${dx}px ${dy}px`;
    const over = document.elementFromPoint(ev.clientX, ev.clientY)?.closest?.('.tile.in')?.parentNode || null;
    if (over !== target) { target?.classList.remove('drop'); over?.classList.add('drop'); target = over; }
  };
  const up = () => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    if (!dragged) return;
    const k = target ? NAMES.indexOf(target.firstElementChild.dataset.m) : -1;
    target?.classList.remove('drop');
    board.classList.remove('dragging');
    g.classList.remove('lift');
    g.style.translate = '';
    if (k >= 0) useAs(k, final());
    setTimeout(() => { dragged = null; }, 0);  // swallow the click that follows
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
}

// ------------------------------------------------------------------ popovers & tooltips

let pop = null;
function closePop(refocus) {
  if (!pop) return;
  const { box, anchor } = pop;
  pop = null;
  anchor.setAttribute('aria-expanded', 'false');
  box.inert = true;
  animate(box, { opacity: 0, scale: 0.97 }, { duration: 0.12 }).then(() => box.remove());
  if (refocus) anchor.focus();
}
async function openPop(anchor, box, placement = 'bottom-start', focus = true) {
  const again = pop?.anchor === anchor;
  closePop();
  if (again) return;
  hideTip();
  box.classList.add('pop');
  document.body.append(box);
  pop = { box, anchor };
  anchor.setAttribute('aria-expanded', 'true');
  const { x, y, placement: side } = await computePosition(anchor, box, { placement, strategy: 'fixed', middleware: [offset(8), flip(), shift({ padding: 12 })] });
  Object.assign(box.style, { left: `${x}px`, top: `${y}px`, visibility: 'visible',
    transformOrigin: `${side.endsWith('end') ? 'right' : 'left'} ${side.startsWith('top') ? 'bottom' : 'top'}` });
  if (!calm.matches) animate(box, { opacity: [0, 1], scale: [0.94, 1] }, { type: 'spring', visualDuration: 0.22, bounce: 0.2 });
  if (focus) (box.querySelector('[data-first]') || box.querySelector('button:not(:disabled)'))?.focus({ preventScroll: true });
}
document.addEventListener('pointerdown', (e) => { if (pop && !pop.box.contains(e.target) && !pop.anchor.contains(e.target)) closePop(); });
document.addEventListener('keydown', (e) => {
  if (!pop) return;
  if (e.key === 'Escape') { e.preventDefault(); closePop(true); return; }
  const dir = { ArrowDown: 1, ArrowUp: -1, ...(pop.box.matches('.uses') && { ArrowRight: 1, ArrowLeft: -1 }) }[e.key];
  if (dir && pop.box.contains(document.activeElement)) {
    e.preventDefault();
    const items = [...pop.box.querySelectorAll('button:not(:disabled)')];
    items[(items.indexOf(document.activeElement) + dir + items.length) % items.length].focus();
  }
});
stage.addEventListener('scroll', () => { closePop(); suggest(null); showJump(); }, { passive: true });

// Pick rows x columns by pointing at the far corner.
function openSize(anchor, k) {
  const m = mats[k], label = el('p');
  const cells = [];
  const paint = (r, c) => {
    label.textContent = `${r} × ${c}`;
    cells.forEach((b, q) => b.classList.toggle('on', Math.floor(q / MAXN) < r && q % MAXN < c));
  };
  for (let r = 1; r <= MAXN; r++) for (let c = 1; c <= MAXN; c++) {
    const now = r === m.rows && c === m.cols;
    cells.push(el('button', {
      'aria-label': `${r} by ${c}`, 'aria-current': now ? 'true' : null, 'data-first': now ? '' : null, tabIndex: now ? 0 : -1,
      'data-r': r, 'data-c': c, onpointerenter: () => paint(r, c), onfocus: () => paint(r, c),
      onclick: () => { closePop(true); setSize(k, r, c); },
    }));
  }
  const pad = el('div', { class: 'pad', onpointerleave: () => paint(m.rows, m.cols) }, ...cells);
  const box = el('div', { class: 'sizes', 'data-tone': tone(k), role: 'dialog', 'aria-label': `Size of ${NAMES[k]}` }, label, pad,
    m.rows === m.cols ? el('button', { class: 'flip', onclick: () => { closePop(true); invert(k); } }, inverseIcon(), 'Inverse') : null);
  pad.addEventListener('keydown', (e) => {
    if (!ARROWS[e.key]) return;
    e.preventDefault();
    e.stopPropagation();
    const [dx, dy] = ARROWS[e.key], { r, c } = e.target.dataset;
    cells[(clamp(+r + dy, 1, MAXN) - 1) * MAXN + clamp(+c + dx, 1, MAXN) - 1].focus();
  });
  paint(m.rows, m.cols);
  openPop(anchor, box, k ? 'bottom-start' : 'top-start');
}

const inverseIcon = () => el('span', { class: 'glyph', 'aria-hidden': 'true' }, 'x', el('sup', {}, '−1'));
async function invert(k) {
  const m = clone(mats[k]);
  if (firstInvalid()) { judge(); return; }
  let r;
  try {
    r = await (await fetch(`${API}/api/inverse${angle === 'deg' ? '?angle=deg' : ''}`, { method: 'POST', body: wire(m) })).json();
  } catch { goOffline(); return; }
  if (mats[k]?.id !== m.id || !sameMatrix(mats[k], m)) return;   // edited meanwhile
  if (r.ok) put(k, r.rows, r.cols, (i, j) => r.cells[i * r.cols + j].f);
  else brieflyNote(r.error === 'no inverse' ? `${NAMES[k]} has no inverse` : r.error);
}

function openMenu(anchor, k) {
  const m = mats[k];
  const item = (ic, text, fn, id) => el('button', { role: 'menuitem', 'data-act': id, onclick: (e) => { closePop(true); fn(e); } }, ic, text);
  const inverse = item(inverseIcon(), 'Inverse', () => invert(k), 'inverse');
  if (m.rows !== m.cols) { inverse.disabled = true; inverse.title = 'Only square matrices have an inverse'; }
  openPop(anchor, el('div', { class: 'menu', role: 'menu' },
    item(icon('Copy'), 'Copy', () => copyText(m.cells.map((r) => r.map(norm).join('\t')).join('\n')), 'copy'),
    item(icon('ClipboardPaste'), 'Paste', () => pasteInto(k), 'paste'),
    el('hr'),
    item(transposeIcon(), 'Transpose', () => put(k, m.cols, m.rows, (i, j) => m.cells[j][i]), 'transpose'),
    inverse,
    el('hr'),
    item(identityIcon(), 'Identity', () => put(k, m.rows, m.cols, (i, j) => (i === j ? '1' : '0')), 'identity'),
    item(icon('Dices'), 'Random', (e) => randomize(k, e.shiftKey), 'random'),
    el('hr'),
    item(icon('Eraser'), 'Clear', () => put(k, m.rows, m.cols, () => ''), 'clear'),
    mats.length > 2 ? item(icon('Trash2'), 'Remove', () => removeMatrix(k), 'remove') : null,
  ), k ? 'bottom-start' : 'top-start');
}
async function pasteInto(k) {
  let rows = null;
  try { rows = parseGrid(await navigator.clipboard.readText()); } catch { brieflyNote('Paste with Ctrl V in the first cell'); return; }
  if (rows) pasteGrid(k, 0, 0, rows);
}

const tip = el('div', { id: 'tip', role: 'tooltip' });
document.body.append(tip);
let tipTimer = 0;
function hideTip() { clearTimeout(tipTimer); tip.classList.remove('on'); }
document.addEventListener('pointerover', (e) => {
  const a = e.target.closest?.('[data-tip]');
  hideTip();
  if (!a || e.pointerType === 'touch' || pop?.anchor === a) return;
  tipTimer = setTimeout(async () => {
    tip.replaceChildren(a.dataset.tip, ...(a.dataset.keys || '').split(' ').filter(Boolean).map((k) => el('kbd', {}, k)));
    const { x, y } = await computePosition(a, tip, { placement: 'bottom', strategy: 'fixed', middleware: [offset(8), flip(), shift({ padding: 8 })] });
    tip.style.left = `${x}px`;
    tip.style.top = `${y}px`;
    tip.classList.add('on');
  }, 350);
});
document.addEventListener('pointerdown', hideTip);

// A fully selected cell already has a ring round it; it doesn't need a text highlight as well.
document.addEventListener('selectionchange', () => {
  const c = document.activeElement;
  if (c?.classList.contains('cell')) c.classList.toggle('all', c.selectionStart === 0 && c.selectionEnd === c.value.length);
  if (c?.matches('.cell, .part')) { drawPowers(c); if (offer) suggest(c); }
});

// ------------------------------------------------------------------ history

// Pausing saves too, but a pause halfway through typing updates that entry instead of adding another.
function remember(paused = false) {
  if (!answers || (paused && !undoStack.length)) return;
  const r = final(), last = history[0];
  if (last && last.angle === answers.angle && sameChain(last.mats, answers.mats)) {
    if (!paused) delete last.paused;
    return;
  }
  if (last?.paused && sameWork(last.mats, answers.mats)) history.shift();
  history.unshift({ t: Date.now(), ...(paused && { paused }), mats: answers.mats.map(({ rows, cols, cells }) => ({ rows, cols, cells })), angle: answers.angle, rows: r.rows, cols: r.cols, cells: r.cells });
  history = history.slice(0, 30);
  store.set('mm.history', history);
}

// Same shapes, and at least half the cells unchanged.
function sameWork(xs, ys) {
  if (xs.length !== ys.length || xs.some((x, k) => x.rows !== ys[k].rows || x.cols !== ys[k].cols)) return false;
  const a = xs.flatMap((m) => m.cells.flat()), b = ys.flatMap((m) => m.cells.flat());
  return a.filter((v, q) => norm(v) !== norm(b[q])).length * 2 <= a.length;
}

function thumb(h) {  // the board in miniature
  const u = 5, g = 5, top = Math.max(...h.mats.slice(1).map((m) => m.rows)), n = h.mats.length;
  let x = 0, s = '';
  const block = (cls, bx, by, rows, cols) => { s += `<rect class="${cls}" x="${bx}" y="${by}" width="${cols * u}" height="${rows * u}" rx="2"/>`; };
  h.mats.forEach((m, k) => {
    const cls = k % 2 ? 'ly' : 'lb';
    if (k) { block(cls, x, (top - m.rows) * u, m.rows, m.cols); block(k === n - 1 ? 'lg' : 'lg mid', x, top * u + g, h.rows, m.cols); }
    else block('lb', 0, top * u + g, m.rows, m.cols);
    x += m.cols * u + g;
  });
  const t = document.createElement('template');
  t.innerHTML = `<svg viewBox="0 0 ${x - g} ${(top + h.rows) * u + g}" width="72" height="56" aria-hidden="true">${s}</svg>`;
  return t.content.firstChild;
}

function historyList() {
  const box = el('div', { class: 'list', role: 'dialog', 'aria-label': 'History' });
  const draw = () => {
    if (!history.length) { box.replaceChildren(el('p', { class: 'none' }, 'Answers you work out are kept here.')); return; }
    box.replaceChildren(
      ...history.map((h, idx) => el('article', {},
        el('button', { class: 'restore', 'aria-label': `Restore ${h.mats.map((m) => `${m.rows} by ${m.cols}`).join(' times ')}`, onclick: () => { closePop(true); restore(h); } },
          thumb(h),
          el('span', { class: 'mini', style: `grid-template-columns:repeat(${Math.min(h.cols, 4)},auto)` },
            ...h.cells.filter((_, q) => q % h.cols < 4 && q < h.cols * 3).map((c) => el('b', {}, present(c).text)))),
        el('div', { class: 'acts' },
          ...mats.map((_, k) => chip(k, () => { closePop(true); useAs(k, h); })),
          el('button', { class: 'ib small', 'data-tip': 'Delete', 'aria-label': 'Delete', onclick: () => { history.splice(idx, 1); store.set('mm.history', history); draw(); } }, icon('X', 18))))),
      el('button', { class: 'wipe', onclick: () => { history = []; store.set('mm.history', history); draw(); } }, 'Clear history'));
  };
  draw();
  return box;
}
function restore(h) {
  pushUndo();
  mats = adopt(h.mats);
  if (h.angle) showAngle(h.angle);
  sync();
}

function openKeys() {
  const rows = [
    ['Next cell', 'Space'], ['Previous cell', 'Shift', 'Enter'], ['Move around', '←', '↑', '↓', '→'], ['Fraction', '/'], ['Power', '^'], ['Complete sin, cos, tan', 'Tab'],
    ['Save to history', 'Ctrl', 'Enter'], ['Use answer as A, B …', 'Alt', 'A'], ['Undo', 'Ctrl', 'Z'], ['Redo', 'Ctrl', 'Y'],
  ];
  openPop($('#keys'), el('div', { class: 'keys', role: 'dialog', 'aria-label': 'Shortcuts' },
    el('dl', {}, ...rows.map(([what, ...ks]) => el('div', {}, el('dt', {}, what), el('dd', {}, ...ks.map((k) => el('kbd', {}, k))))))), 'bottom-end');
}

// ------------------------------------------------------------------ copy, theme, wiring

const toText = (r) => Array.from({ length: r.rows }, (_, i) => r.cells.slice(i * r.cols, (i + 1) * r.cols).map((c) => present(c).copy).join('\t')).join('\n');
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); }
  catch {
    const back = document.activeElement, ta = el('textarea', { value: text });
    document.body.append(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    back?.focus?.({ preventScroll: true });
  }
  brieflyNote('Copied', 1200);
}

for (const b of document.querySelectorAll('nav .ib')) {
  b.type = 'button';
  b.setAttribute('aria-label', b.dataset.tip);
  if (b.dataset.icon) b.append(icon(b.dataset.icon));
}
$('#undo').addEventListener('click', undo);
$('#redo').addEventListener('click', redo);
$('#history').addEventListener('click', () => openPop($('#history'), historyList(), 'bottom-end'));
$('#keys').addEventListener('click', openKeys);

// ------------------------------------------------------------------ settings

const oldTheme = store.get('mm.theme', null);   // saved before there was a settings panel
if (oldTheme && !store.get('mm.settings', null)) settings.theme = oldTheme;
function applyTheme() {
  if (settings.theme === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = settings.theme;
}
applyTheme();

function openSettings() {
  const row = (label, name, options) => {
    const seg = el('div', { class: 'seg', role: 'group', 'aria-label': label });
    seg.append(...options.map(([value, text]) => el('button', {
      'data-set': `${name}:${value}`, 'aria-pressed': String(settings[name] === value),
      onclick: (e) => {
        settings[name] = value;
        store.set('mm.settings', settings);
        for (const b of seg.children) b.setAttribute('aria-pressed', String(b === e.currentTarget));
        shownAs = new WeakMap();
        applyTheme();
        layout();
      },
    }, text)));
    return el('div', { class: 'set' }, el('span', {}, label), seg);
  };
  openPop($('#settings'), el('div', { class: 'settings', role: 'dialog', 'aria-label': 'Settings' },
    row('Decimal places', 'places', PLACES.map((p) => [p, p])),
    row('Answers as', 'form', [['decimal', 'Decimals'], ['fraction', 'Fractions']]),
    row('Large numbers', 'group', [[false, '1234567'], [true, '1,234,567']]),
    row('Theme', 'theme', [['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']])), 'bottom-end');
}
$('#settings').addEventListener('click', openSettings);

// Phones: keep everything above the on-screen keyboard. iPhones only shrink the visual viewport, and zoom in on
// small text fields unless told not to (pinching still works there).
if (CSS.supports('-webkit-touch-callout', 'none')) $('meta[name="viewport"]').content += ', maximum-scale=1';
if (coarse.matches && window.visualViewport) {
  const fit = () => {
    if (visualViewport.scale > 1.01) return;   // zoomed in by hand
    const covered = document.documentElement.clientHeight - visualViewport.height > 80;
    document.body.style.height = covered ? `${visualViewport.height}px` : '';
    if (covered) window.scrollTo(0, 0);
  };
  visualViewport.addEventListener('resize', fit);
  visualViewport.addEventListener('scroll', fit);
}

let settle = 0, stageH = 0;
new ResizeObserver(() => {   // follow the window without springs
  board.classList.add('snap');
  layout();
  if (stage.clientHeight < stageH) document.activeElement.closest?.('.tile')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });   // a keyboard slid in
  stageH = stage.clientHeight;
  clearTimeout(settle);
  settle = setTimeout(() => board.classList.remove('snap'), 120);
}).observe(stage);

document.documentElement.style.setProperty('--spring', String(spring({ keyframes: [0, 1], visualDuration: 0.36, bounce: 0.16 })));
showAngle(angle);
sync();
if (!coarse.matches) focusCell(0, 0, 0);
