'use strict';

// When opened straight from disk, talk to the default server port.
const API = location.protocol.startsWith('http') ? '' : 'http://localhost:8080';
const MAXN = 8;
const NAMES = ['A', 'B', 'C', 'D', 'E', 'F'];  // up to 6 matrices = 5 multiplications
const MAXM = NAMES.length;
const ALLOWED_KEY = /^[0-9.+\-\/*^()eE√π°sqrtincoapbSQRTINCOAPB]$/;
const PLAIN3 = /^[+-]?(?:\d+\.?\d{0,3}|\.\d{1,3})$/;  // already shown as typed, no preview needed

const $ = (s) => document.querySelector(s);
function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}
function button(cls, text, onClick, title) {
  const b = el('button', cls, text);
  b.type = 'button';
  if (title) b.title = title;
  if (onClick) b.addEventListener('click', onClick);
  return b;
}
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
};

// ------------------------------------------------------------------ expressions
// Mirrors src/expr.hpp in floating point. Used to validate cells as you type and
// to preview their value; the C++ engine does the real (exact where possible) math.

function evalExpr(s, degrees) {
  let p = 0;
  const peek = (t) => s.startsWith(t, p);
  const eat = (t) => (peek(t) ? ((p += t.length), true) : false);
  const fail = () => { throw new Error('bad'); };
  const val = (v) => ({ v, deg: false });
  const startsPrimary = () => p < s.length && /[0-9.(a-z√π]/.test(s[p]);

  function expr() {
    let v = term();
    while (s[p] === '+' || s[p] === '-') { const op = s[p++]; const w = term(); v = val(op === '+' ? v.v + w.v : v.v - w.v); }
    return v;
  }
  function term() {
    let v = unary();
    for (;;) {
      let op = s[p];
      if (op === '*' || op === '/') p++;
      else if (startsPrimary()) op = '*';
      else return v;
      const w = unary();
      if (op === '/' && w.v === 0) fail();
      v = val(op === '*' ? v.v * w.v : v.v / w.v);
    }
  }
  function unary() {
    if (eat('-')) return val(-unary().v);
    if (eat('+')) return unary();
    return power();
  }
  function power() {
    const b = postfix();
    if (!eat('^')) return b;
    return val(pow(b.v, unary().v));
  }
  function postfix() {
    const v = primary();
    if (eat('°')) v.deg = true;
    return v;
  }
  function primary() {
    if (p >= s.length) fail();
    if (eat('(')) { const v = expr(); if (!eat(')')) fail(); return v; }
    if (eat('pi') || eat('π')) return val(Math.PI);
    if (eat('√') || eat('sqrt') || eat('root')) return val(pow(postfix().v, 1 / 2));
    if (eat('cbrt')) return val(pow(postfix().v, 1 / 3));
    for (const f of ['sin', 'cos', 'tan']) {
      if (!eat(f)) continue;
      const x = postfix();
      const a = x.deg || degrees ? ((x.v % 360) * Math.PI) / 180 : x.v;
      if (f === 'tan' && Math.abs(Math.cos(a)) < 1e-15) fail();
      return val(Math[f](a));
    }
    const m = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(s.slice(p));
    if (!m) fail();
    p += m[0].length;
    return val(Number(m[0]));
  }
  function pow(b, e) {
    if (b < 0 && !Number.isInteger(e)) {  // odd roots of negatives are real: (-8)^(1/3) = -2
      for (let q = 3; q <= 11; q += 2) {
        const pq = Math.round(e * q);
        if (Math.abs(e * q - pq) < 1e-9) return (pq % 2 ? -1 : 1) * Math.pow(-b, e);
      }
      fail();
    }
    if (b === 0 && e < 0) fail();
    return Math.pow(b, e);
  }

  if (s === '') return 0;
  const v = expr();
  if (p !== s.length || !Number.isFinite(v.v)) fail();
  return v.v;
}

function cellValue(s) {
  try { return evalExpr(s, angle === 'deg'); } catch { return null; }
}
// Rounds to 3 places: 1.41421 -> "1.414", 2.5 -> "2.5", -0.0001 -> "0".
function fmt3(v) {
  const s = (Math.round(v * 1000) / 1000).toFixed(3).replace(/\.?0+$/, '');
  return s === '-0' ? '0' : s;
}
const approx3 = (v) => Math.abs(Math.round(v * 1000) / 1000 - v) > 1e-12;

// ------------------------------------------------------------------ state

function blank(rows, cols) {
  return { rows, cols, cells: Array.from({ length: rows }, () => Array(cols).fill('')) };
}
function resized(m, rows, cols) {
  return {
    rows, cols,
    cells: Array.from({ length: rows }, (_, i) =>
      Array.from({ length: cols }, (_, j) => (m.cells[i] && m.cells[i][j] != null ? m.cells[i][j] : ''))),
  };
}
const clone = (m) => ({ rows: m.rows, cols: m.cols, cells: m.cells.map((r) => r.slice()) });
const cloneAll = (ms) => ms.map(clone);
const norm = (v) => (v === '' ? '0' : v);
const sameMatrix = (x, y) => x.rows === y.rows && x.cols === y.cols &&
  x.cells.every((r, i) => r.every((v, j) => norm(v) === norm(y.cells[i][j])));
const sameChain = (xs, ys) => xs.length === ys.length && xs.every((x, k) => sameMatrix(x, ys[k]));

function validSaved(m) {
  return m && m.rows >= 1 && m.cols >= 1 && m.rows <= MAXN && m.cols <= MAXN && Array.isArray(m.cells) &&
    m.cells.length === m.rows && m.cells.every((r) => Array.isArray(r) && r.length === m.cols);
}
const validChain = (ms) => Array.isArray(ms) && ms.length >= 2 && ms.length <= MAXM && ms.every(validSaved) &&
  ms.every((m, k) => k === 0 || ms[k - 1].cols === m.rows);
function loadSaved() {
  const s = store.get('mm.chain', null);
  if (s && validChain(s.mats)) return s.mats;
  const old = store.get('mm.inputs', null);  // saved by the two-matrix version
  if (old && validChain([old.A, old.B])) return [old.A, old.B];
  return [{ rows: 2, cols: 2, cells: [['1', '2'], ['3', '4']] }, { rows: 2, cols: 2, cells: [['5', '6'], ['7', '8']] }];
}

let mats = loadSaved();
let result = null;          // { rows, cols, cells:[{f,d,x,a}], us, rtt, mats, angle }
let prevCells = null;
let stale = false;
let live = store.get('mm.live', true);
let angle = store.get('mm.angle', 'deg');
let history = store.get('mm.history', []);
if (!Array.isArray(history)) history = [];
history = history.filter((h) => h && (h.mats || (h.a && h.b))).map((h) => (h.mats ? h : { ...h, mats: [h.a, h.b] }));
const undoStack = [];
let lastCell = [0, 0, 0];   // where the keypad inserts when no cell has focus

const workspace = $('#workspace');
const cardR = el('div', 'card rcard');
cardR.id = 'cardR';
let cards = [];
let inputs = [];

// ------------------------------------------------------------------ matrix cards

function renderAll() {
  closePicker();
  workspace.textContent = '';
  cards = [];
  inputs = [];
  mats.forEach((_, k) => {
    if (k) workspace.append(el('div', 'op', '×'));
    const card = el('div', 'card mcard');
    card.id = `card${NAMES[k]}`;
    card.dataset.m = NAMES[k];
    cards.push(card);
    workspace.append(card);
    renderMatrix(k);
  });
  if (mats.length < MAXM) {
    const add = button('add-card', null, addMatrix, `Multiply by another matrix (up to ${MAXM})`);
    add.append(el('span', 'plus', '+'), el('span', null, `× ${NAMES[mats.length]}`));
    workspace.append(add);
  }
  workspace.append(el('div', 'op', '='), cardR);
}

function renderMatrix(k) {
  const m = mats[k];
  const name = NAMES[k];
  const card = cards[k];
  card.textContent = '';

  const head = el('div', 'card-head');
  const sizeBtn = button('size-btn', null, null, 'Pick a size');
  sizeBtn.append(el('span', null, `${m.rows} × ${m.cols}`), el('span', 'caret', '▾'));
  sizeBtn.addEventListener('click', (e) => { e.stopPropagation(); openPicker(k, sizeBtn); });
  const steps = el('div', 'steppers');
  steps.append(stepper(k, 'rows'), stepper(k, 'cols'));
  head.append(el('span', 'mtag', name), sizeBtn, steps);
  if (mats.length > 2) head.append(button('rm-btn', '✕', () => removeMatrix(k), `Remove ${name} from the product`));

  const wrap = el('div', 'matrix');
  const grid = el('div', 'grid');
  grid.style.gridTemplateColumns = `repeat(${m.cols}, auto)`;
  inputs[k] = [];
  for (let i = 0; i < m.rows; i++) {
    const row = [];
    for (let j = 0; j < m.cols; j++) {
      const box = el('div', 'cbox');
      const inp = el('input', 'cell');
      inp.value = m.cells[i][j];
      inp.placeholder = '0';
      inp.autocomplete = 'off';
      inp.spellcheck = false;
      inp.setAttribute('aria-label', `${name} row ${i + 1} column ${j + 1}`);
      wireCell(inp, k, i, j);
      box.append(inp, el('span', 'cval'));
      fit(inp);
      markValidity(inp);
      grid.append(box);
      row.push(inp);
    }
    inputs[k].push(row);
  }
  wrap.append(grid);

  const tools = el('div', 'tools');
  tools.append(
    button('tool', 'Clear', () => edit(k, (mm) => blank(mm.rows, mm.cols)), 'Set every cell to 0'),
    button('tool', 'Identity', () => edit(k, (mm) => {
      const r = blank(mm.rows, mm.cols);
      for (let i = 0; i < mm.rows; i++) for (let j = 0; j < mm.cols; j++) r.cells[i][j] = i === j ? '1' : '0';
      return r;
    }), 'Ones on the diagonal'),
    button('tool', 'Random', (e) => edit(k, (mm) => {
      const r = blank(mm.rows, mm.cols);
      const rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
      for (const row of r.cells) for (let j = 0; j < row.length; j++) {
        row[j] = e.shiftKey ? `${rnd(-9, 9)}/${rnd(1, 6)}`.replace(/\/1$/, '') : String(rnd(-9, 9));
      }
      return r;
    }), 'Random integers (Shift+click for fractions)'),
    button('tool', 'Transpose', () => edit(k, (mm) => ({
      rows: mm.cols, cols: mm.rows,
      cells: Array.from({ length: mm.cols }, (_, i) => Array.from({ length: mm.rows }, (_, j) => mm.cells[j][i])),
    })), 'Swap rows and columns'),
    button('tool', 'Copy', () => copyText(toTSV(mats[k].cells.map((r) => r.map(norm))), `Copied ${name}`), 'Copy as tab-separated text (pastes into Excel)'),
  );
  card.append(head, wrap, tools);
}

function stepper(k, dim) {
  const m = mats[k];
  const w = el('div', 'stepper');
  const linked = (dim === 'cols' && k < mats.length - 1) || (dim === 'rows' && k > 0);
  if (linked) {
    w.classList.add('linked');
    const [x, y] = dim === 'cols' ? [k, k + 1] : [k - 1, k];
    w.title = `${NAMES[x]}'s columns and ${NAMES[y]}'s rows are linked so the product is always defined`;
  }
  const minus = button(null, '−', () => setSize(k, m.rows - (dim === 'rows'), m.cols - (dim === 'cols')), `Fewer ${dim}`);
  const plus = button(null, '+', () => setSize(k, m.rows + (dim === 'rows'), m.cols + (dim === 'cols')), `More ${dim}`);
  minus.disabled = m[dim] <= 1;
  plus.disabled = m[dim] >= MAXN;
  w.append(el('span', 'st-label', dim), minus, el('span', 'st-val', String(m[dim])), plus);
  return w;
}

// Applies a whole-matrix transformation (with undo), keeping neighbours linked.
function edit(k, fn) {
  pushUndo();
  mats[k] = fn(clone(mats[k]));
  relink(k);
  renderAll();
  changed();
}
function setSize(k, rows, cols, withUndo = true) {
  rows = Math.max(1, Math.min(MAXN, rows));
  cols = Math.max(1, Math.min(MAXN, cols));
  if (rows === mats[k].rows && cols === mats[k].cols) return;
  if (withUndo) pushUndo();
  mats[k] = resized(mats[k], rows, cols);
  relink(k);
  renderAll();
  changed();
}
// After matrix k changed shape, resize its neighbours so every product stays defined.
function relink(k) {
  const prev = mats[k - 1], next = mats[k + 1];
  if (prev && prev.cols !== mats[k].rows) mats[k - 1] = resized(prev, prev.rows, mats[k].rows);
  if (next && next.rows !== mats[k].cols) mats[k + 1] = resized(next, mats[k].cols, next.cols);
}

function addMatrix() {
  if (mats.length >= MAXM) return;
  pushUndo();
  const n = mats[mats.length - 1].cols;
  mats.push(blank(n, n));
  renderAll();
  changed();
  focusCell(mats.length - 1, 0, 0);
  flash(mats.length - 1);
}
function removeMatrix(k) {
  if (mats.length <= 2) return;
  pushUndo();
  mats.splice(k, 1);
  if (k > 0 && k < mats.length) relink(k - 1);
  renderAll();
  changed();
  toast(`Removed ${NAMES[k]}`);
}

// ------------------------------------------------------------------ cell input

function fit(inp) {
  inp.style.width = `calc(${Math.max(3, inp.value.length)}ch + 18px)`;
}
function isValid(v) { return cellValue(v) !== null; }
function markValidity(inp) {
  const v = cellValue(inp.value);
  inp.classList.toggle('bad', v === null);
  inp.title = v === null ? 'Not a number. Use e.g. 3, -2.5, 1/3, √2, sin(30), 2π' : '';
  const cap = inp.nextSibling;
  if (cap) cap.textContent = v === null || inp.value === '' || PLAIN3.test(inp.value) ? '' : `${approx3(v) ? '≈' : '='} ${fmt3(v)}`;
}
function nudge(inp) {
  inp.classList.remove('nudge');
  void inp.offsetWidth;
  inp.classList.add('nudge');
}
function refreshAllCells() { inputs.forEach((rows) => rows.forEach((row) => row.forEach(markValidity))); }

function wireCell(inp, k, i, j) {
  inp.addEventListener('input', () => {
    const v = inp.value.replace(/−/g, '-').replace(/[×·]/g, '*').replace(/\s+/g, '').toLowerCase();
    if (v !== inp.value) {
      const at = inp.selectionStart - (inp.value.length - v.length);
      inp.value = v;
      inp.setSelectionRange(at, at);
    }
    mats[k].cells[i][j] = v;
    fit(inp);
    markValidity(inp);
    changed();
  });
  inp.addEventListener('focus', () => { inp.select(); lastCell = [k, i, j]; });
  inp.addEventListener('mousedown', (e) => {
    if (document.activeElement !== inp) { e.preventDefault(); inp.focus(); }
  });
  inp.addEventListener('keydown', (e) => onCellKey(e, inp, k, i, j));
  inp.addEventListener('paste', (e) => onPaste(e, k, i, j));
}

function order() {
  const list = [];
  mats.forEach((m, k) => { for (let i = 0; i < m.rows; i++) for (let j = 0; j < m.cols; j++) list.push([k, i, j]); });
  return list;
}
function focusCell(k, i, j) {
  const inp = inputs[k] && inputs[k][i] && inputs[k][i][j];
  if (inp) { inp.focus(); inp.select(); return true; }
  return false;
}
function step(k, i, j, dir) {
  const list = order();
  const n = list.findIndex(([a, b, c]) => a === k && b === i && c === j);
  const t = list[n + dir];
  return t ? focusCell(...t) : false;
}

function onCellKey(e, inp, k, i, j) {
  if (e.ctrlKey || e.metaKey) {
    if (e.key === 'Enter') { e.preventDefault(); computeNow(true); }
    return;
  }
  if (e.altKey) return;
  const s = inp.selectionStart, en = inp.selectionEnd, len = inp.value.length;
  const allSel = s === 0 && en === len;
  switch (e.key) {
    case 'Enter':
      e.preventDefault();
      if (e.shiftKey) step(k, i, j, -1);
      else if (!step(k, i, j, 1)) { computeNow(true); flash('R'); }
      return;
    case 'Tab':
      if (step(k, i, j, e.shiftKey ? -1 : 1)) e.preventDefault();
      return;
    case ' ': case ',': case ';':
      e.preventDefault();
      step(k, i, j, 1);
      return;
    case 'ArrowUp': e.preventDefault(); focusCell(k, i - 1, j); return;
    case 'ArrowDown': e.preventDefault(); focusCell(k, i + 1, j); return;
    case 'ArrowLeft':
      if (allSel || (s === 0 && en === 0)) { e.preventDefault(); focusCell(k, i, j - 1); }
      return;
    case 'ArrowRight':
      if (allSel || (s === len && en === len)) { e.preventDefault(); focusCell(k, i, j + 1); }
      return;
    case 'Backspace':
      if (len === 0) { e.preventDefault(); step(k, i, j, -1); }
      return;
    case 'Escape': inp.blur(); return;
  }
  if (e.key.length === 1 && !ALLOWED_KEY.test(e.key)) { e.preventDefault(); nudge(inp); }
}

// Inserts text at the cursor of the focused (or last used) cell. A selection gets wrapped
// (select 30, press sin → sin(30)); otherwise the cursor lands between `text` and `close`.
function insertIntoCell(text, close = '') {
  let inp = document.activeElement;
  if (!(inp instanceof HTMLInputElement && inp.classList.contains('cell'))) {
    const [k, i, j] = lastCell;
    inp = (inputs[k] && inputs[k][i] && inputs[k][i][j]) || inputs[0][0][0];
    inp.focus();
    inp.setSelectionRange(inp.value.length, inp.value.length);
  }
  const s = inp.selectionStart, e = inp.selectionEnd;
  const inner = inp.value.slice(s, e);
  inp.value = inp.value.slice(0, s) + text + inner + close + inp.value.slice(e);
  const at = s + text.length + (inner ? inner.length + close.length : 0);
  inp.setSelectionRange(at, at);
  inp.dispatchEvent(new Event('input'));
}

// Accepts Excel/TSV, "1 2; 3 4", "[[1,2],[3,4]]", "{{1,2},{3,4}}".
function parseGrid(text) {
  let t = text.replace(/−/g, '-').trim();
  if (!t) return null;
  t = t.replace(/[\]}]\s*[,;]?\s*[[{]/g, '\n').replace(/[[\]{}]/g, '');
  const rows = t.split(/\r?\n|;/).map((r) => r.trim()).filter(Boolean)
    .map((r) => r.split(/[\s,]+/).filter(Boolean));
  return rows.length ? rows : null;
}

function onPaste(e, k, i, j) {
  const text = (e.clipboardData || window.clipboardData).getData('text');
  const grid = parseGrid(text);
  if (!grid || (grid.length === 1 && grid[0].length === 1)) return; // single value: let the input handle it
  e.preventDefault();
  pushUndo();
  const rect = grid.length > 1 && grid.every((r) => r.length === grid[0].length);
  let count = 0;
  if (rect && i === 0 && j === 0) {
    mats[k] = resized(mats[k], Math.min(MAXN, grid.length), Math.min(MAXN, grid[0].length));
    relink(k);
  }
  const m = mats[k];
  const put = (r, c, v) => { m.cells[r][c] = v.toLowerCase(); count++; };
  if (grid.length > 1) {
    grid.forEach((row, r) => row.forEach((v, c) => { if (i + r < m.rows && j + c < m.cols) put(i + r, j + c, v); }));
  } else {
    let n = i * m.cols + j;
    for (const v of grid[0]) {
      if (n >= m.rows * m.cols) break;
      put(Math.floor(n / m.cols), n % m.cols, v);
      n++;
    }
  }
  renderAll();
  changed();
  toast(`Pasted ${count} value${count === 1 ? '' : 's'} into ${NAMES[k]}`);
}

// ------------------------------------------------------------------ compute

let timer = 0;
let seqNo = 0;

function changed() {
  store.set('mm.chain', { mats });
  renderDims();
  undoBtn.disabled = undoStack.length === 0;
  if (live) { clearTimeout(timer); timer = setTimeout(() => compute(false), 30); }
  else { stale = true; cardR.classList.add('stale'); }
}
function computeNow(commit) { clearTimeout(timer); return compute(commit); }

function firstInvalid() {
  for (let k = 0; k < mats.length; k++) {
    const m = mats[k];
    for (let i = 0; i < m.rows; i++) for (let j = 0; j < m.cols; j++) {
      if (!isValid(m.cells[i][j])) return { n: NAMES[k], i, j, v: m.cells[i][j] };
    }
  }
  return null;
}
const serialize = (m) => `${m.rows} ${m.cols}\n` + m.cells.map((r) => r.map(norm).join(' ')).join('\n');

async function compute(commit) {
  const bad = firstInvalid();
  if (bad) {
    seqNo++;
    showResultMessage(`${bad.n}[${bad.i + 1},${bad.j + 1}] “${bad.v}” isn't a number`, true);
    return null;
  }
  const ms = cloneAll(mats);
  const ang = angle;
  const my = ++seqNo;
  const t0 = performance.now();
  let data;
  try {
    const r = await fetch(API + '/api/multiply' + (ang === 'deg' ? '?angle=deg' : ''),
      { method: 'POST', body: ms.map(serialize).join('\n') });
    data = await r.json();
  } catch {
    setStatus(false);
    if (my === seqNo) showResultMessage('Cannot reach the C++ engine. Start it with run.bat (see README).', true);
    return null;
  }
  setStatus(true);
  if (my !== seqNo) return null;  // a newer request superseded this one
  const rtt = performance.now() - t0;
  if (!data.ok) {
    if (data.matrix) {
      const k = NAMES.indexOf(data.matrix), m = mats[k];
      const inp = m && inputs[k][Math.floor(data.index / m.cols)][data.index % m.cols];
      if (inp) { inp.classList.add('bad'); inp.title = data.error; }
    }
    showResultMessage(data.error, true);
    return null;
  }
  prevCells = result && result.rows === data.rows && result.cols === data.cols ? result.cells : null;
  result = { rows: data.rows, cols: data.cols, cells: data.cells, us: data.us, rtt, mats: ms, angle: ang };
  stale = false;
  renderResult();
  if (commit) addHistory(result);
  return result;
}

// ------------------------------------------------------------------ result card

function fmtMinus(s) { return s.replace(/^-/, '−'); }

function valueNode(c) {
  const span = el('span', 'rval');
  if (!c.x) span.append(el('span', 'approx', '≈'));
  span.append(document.createTextNode(fmtMinus(c.d)));
  return span;
}
const cellTitle = (c) => `${c.a ? 'Value' : 'Exact'}: ${c.f}\nRounded: ${c.x ? '' : '≈ '}${c.d}\nClick to copy`;

function resultHead() {
  const head = el('div', 'card-head');
  head.append(el('span', 'mtag', '='));
  if (result) head.append(el('span', 'size-btn', `${result.rows} × ${result.cols}`));
  head.append(el('span', 'places', '3 decimal places'));
  return head;
}

function showResultMessage(msg, isErr) {
  if (isErr) result = null;  // never let Alt+letter reuse an answer that no longer matches the inputs
  cardR.textContent = '';
  cardR.classList.remove('stale');
  cardR.append(resultHead(), el('div', 'result-empty' + (isErr ? ' err' : ''), msg), useRow(false));
  $('#timing').textContent = '';
}

// "Use as [A][B]…" chips; one per matrix currently in the chain.
function useChips(cls, r, enabled) {
  return mats.map((_, k) => {
    const b = button(cls, NAMES[k], () => loadInto(k, r), `Put this answer into ${NAMES[k]}${cls === 'use-chip' ? ` (Alt+${NAMES[k]})` : ''}`);
    b.dataset.m = NAMES[k];
    b.disabled = !enabled;
    return b;
  });
}

function useRow(enabled) {
  const row = el('div', 'use-row');
  const copy = button('use-btn', 'Copy', () => copyText(toTSV(result.cells.reduce((rows, c, k) => {
    if (k % result.cols === 0) rows.push([]);
    rows[rows.length - 1].push(c.d);
    return rows;
  }, [])), 'Copied result'), 'Copy as tab-separated text');
  copy.disabled = !enabled;
  row.append(el('span', 'use-label', 'Use as'), ...useChips('use-chip', result, enabled), copy);
  return row;
}

function renderResult() {
  cardR.textContent = '';
  cardR.classList.toggle('stale', stale);
  if (!result) { showResultMessage('Type numbers into the matrices', false); return; }
  const wrap = el('div', 'matrix');
  const grid = el('div', 'grid');
  grid.style.gridTemplateColumns = `repeat(${result.cols}, auto)`;
  result.cells.forEach((c, k) => {
    const i = Math.floor(k / result.cols), j = k % result.cols;
    const d = el('div', 'rcell');
    if (prevCells && prevCells[k] && prevCells[k].f !== c.f) d.classList.add('changed');
    d.title = cellTitle(c);
    d.append(valueNode(c));
    d.addEventListener('mouseenter', () => explain(i, j, d));
    d.addEventListener('mouseleave', unexplain);
    d.addEventListener('click', () => copyText(c.d, `Copied ${c.d}`));
    grid.append(d);
  });
  prevCells = null;
  wrap.append(grid);
  cardR.append(resultHead(), wrap, useRow(true));
  $('#timing').textContent = `C++ compute ${fmtUs(result.us)} · round trip ${result.rtt.toFixed(1)} ms`;
}
function fmtUs(us) { return us < 1000 ? `${us.toFixed(1)} µs` : `${(us / 1000).toFixed(2)} ms`; }

const tag = (name, text) => { const s = el('span', 'tm', text); s.dataset.m = name; return s; };

// Highlight the row of the first matrix and the column of the last, and spell out the product.
function explain(i, j, cellEl) {
  if (!result || stale) return;
  cellEl.classList.add('hl');
  const ms = result.mats, n = ms.length;
  const first = NAMES[0], last = NAMES[n - 1];
  if (sameChain(ms, mats)) {
    inputs[0][i] && inputs[0][i].forEach((x) => x.classList.add('hl'));
    inputs[n - 1].forEach((row) => row[j] && row[j].classList.add('hl'));
  }
  const ex = $('#explain');
  ex.textContent = '';
  const c = result.cells[i * result.cols + j];
  ex.append(el('span', 'tc', `[${i + 1},${j + 1}]`), ' = ');
  if (n === 2) {
    const show = (v) => { const t = norm(v); return /^-|[^0-9.]/.test(t) ? `(${t})` : t; };
    for (let k = 0; k < ms[0].cols; k++) {
      if (k) ex.append(' + ');
      ex.append(tag(first, show(ms[0].cells[i][k])), '·', tag(last, show(ms[1].cells[k][j])));
    }
  } else {
    ex.append('row ', tag(first, `${i + 1} of ${first}`), ' · ', NAMES.slice(1, n - 1).join(' · '),
      ' · column ', tag(last, `${j + 1} of ${last}`));
  }
  ex.append(' = ', el('span', 'tc', (c.x ? '' : '≈ ') + c.d));
}
function unexplain() {
  document.querySelectorAll('.hl').forEach((x) => x.classList.remove('hl'));
  $('#explain').textContent = 'Hover over a result cell to see how it was computed.';
}

// ------------------------------------------------------------------ reuse & history

function loadInto(k, r) {
  if (!r || !mats[k]) return;
  addHistory(r);
  pushUndo();
  // Full-precision values (exact fractions where possible), so reuse doesn't compound rounding.
  const cells = Array.from({ length: r.rows }, (_, i) => Array.from({ length: r.cols }, (_, j) => r.cells[i * r.cols + j].f));
  mats[k] = { rows: r.rows, cols: r.cols, cells };
  relink(k);
  renderAll();
  flash(k);
  toast(`Answer → ${NAMES[k]}`);
  changed();
}

function addHistory(r) {
  const last = history[0];
  if (last && sameChain(last.mats, r.mats) && last.angle === r.angle) return;
  history.unshift({ t: Date.now(), mats: cloneAll(r.mats), angle: r.angle, rows: r.rows, cols: r.cols, cells: r.cells });
  history = history.slice(0, 30);
  store.set('mm.history', history);
  renderHistory();
}

function renderHistory() {
  const list = $('#historyList');
  list.textContent = '';
  if (!history.length) {
    list.append(el('div', 'h-empty', 'No saved calculations yet. Press Ctrl+Enter or Multiply to save one.'));
    return;
  }
  history.forEach((h, idx) => {
    const item = el('div', 'h-item');
    const top = el('div', 'h-top');
    top.append(el('span', null, `${h.mats.map((m) => `${m.rows}×${m.cols}`).join(' · ')} → ${h.rows}×${h.cols}`),
      el('span', null, new Date(h.t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })));
    const mini = el('div', 'h-mini');
    mini.style.gridTemplateColumns = `repeat(${h.cols}, auto)`;
    for (const c of h.cells) mini.append(el('span', null, fmtMinus(c.d)));
    const acts = el('div', 'h-actions');
    acts.append(
      el('span', 'h-to', '→'),
      ...useChips(null, h, true),
      button(null, 'Restore', () => {
        pushUndo();
        mats = cloneAll(h.mats);
        if (h.angle) setAngle(h.angle, false);
        renderAll(); mats.forEach((_, k) => flash(k)); changed();
      }, 'Load the matrices that produced this'),
      button('del', '✕', () => { history.splice(idx, 1); store.set('mm.history', history); renderHistory(); }, 'Remove'),
    );
    item.append(top, mini, acts);
    list.append(item);
  });
}

// ------------------------------------------------------------------ misc UI

function pushUndo() {
  undoStack.push(cloneAll(mats));
  if (undoStack.length > 100) undoStack.shift();
}
function undo() {
  const s = undoStack.pop();
  if (!s) return;
  mats = s;
  renderAll();
  renderHistory();
  changed();
  toast('Undone');
}

function renderDims() {
  const d = $('#dims');
  d.textContent = '';
  const b = (name, t) => { const x = el('b', 'tm', t); x.dataset.m = name; return x; };
  mats.forEach((m, k) => {
    if (k) d.append('  ·  ');
    d.append(b(NAMES[k], NAMES[k]), ` ${m.rows}×${m.cols}`);
  });
  d.append('  →  ', b('R', '='), ` ${mats[0].rows}×${mats[mats.length - 1].cols}`);
}

function setStatus(ok) {
  const s = $('#status');
  s.classList.toggle('ok', ok);
  s.classList.toggle('down', !ok);
  $('#statusText').textContent = ok ? 'C++ engine connected' : 'Engine offline';
}
async function ping() {
  try {
    const r = await fetch(API + '/api/ping');
    const j = await r.json();
    setStatus(!!j.ok);
    if (j.ok) $('#status').title = `${j.engine} v${j.version}`;
    return j.ok;
  } catch { setStatus(false); return false; }
}

function flash(k) {
  const c = k === 'R' ? cardR : cards[k];
  if (!c) return;
  c.classList.add('flash');
  setTimeout(() => c.classList.remove('flash'), 600);
}

let toastTimer = 0;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 1400);
}

const toTSV = (rows) => rows.map((r) => r.join('\t')).join('\n');
async function copyText(text, msg) {
  try { await navigator.clipboard.writeText(text); toast(msg); }
  catch {
    const ta = el('textarea');
    ta.value = text;
    document.body.append(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    toast(msg);
  }
}

// Size picker popover (hover to preview, click to apply)
let picker = null;
function closePicker() { if (picker) { picker.remove(); picker = null; } }
function openPicker(k, anchor) {
  const name = NAMES[k];
  if (picker && picker.dataset.for === name) { closePicker(); return; }
  closePicker();
  const m = mats[k];
  picker = el('div', 'picker');
  picker.dataset.for = name;
  const label = el('div', 'pk-label', `${name}: ${m.rows} × ${m.cols}`);
  const grid = el('div', 'pk-grid');
  const cellsEls = [];
  const paint = (r, c) => {
    cellsEls.forEach((x) => x.classList.toggle('on', +x.dataset.r <= r && +x.dataset.c <= c));
    label.textContent = `${name}: ${r} × ${c}`;
  };
  for (let r = 1; r <= MAXN; r++) for (let c = 1; c <= MAXN; c++) {
    const s = button('pk-cell', null, () => { closePicker(); setSize(k, r, c); }, `${r} × ${c}`);
    s.dataset.r = r; s.dataset.c = c;
    if (r === m.rows && c === m.cols) s.classList.add('cur');
    s.addEventListener('mouseenter', () => paint(r, c));
    cellsEls.push(s);
    grid.append(s);
  }
  grid.addEventListener('mouseleave', () => paint(m.rows, m.cols));
  picker.append(label, grid);
  picker.addEventListener('click', (e) => e.stopPropagation());
  document.body.append(picker);
  paint(m.rows, m.cols);
  const r = anchor.getBoundingClientRect();
  const w = picker.offsetWidth;
  picker.style.top = `${r.bottom + 6}px`;
  picker.style.left = `${Math.max(8, Math.min(window.innerWidth - w - 8, r.left))}px`;
}
document.addEventListener('click', closePicker);
window.addEventListener('resize', closePicker);
window.addEventListener('scroll', closePicker, true);

// ------------------------------------------------------------------ keypad & angle unit

function setAngle(a, recompute = true) {
  angle = a;
  store.set('mm.angle', a);
  document.querySelectorAll('#angleSeg button').forEach((b) => b.classList.toggle('on', b.dataset.angle === a));
  refreshAllCells();
  if (recompute) changed();
}
document.querySelectorAll('#angleSeg button').forEach((b) => b.addEventListener('click', () => setAngle(b.dataset.angle)));

document.querySelectorAll('#keypad [data-ins]').forEach((b) => {
  b.addEventListener('mousedown', (e) => e.preventDefault());  // keep focus in the cell
  b.addEventListener('click', () => insertIntoCell(b.dataset.ins, b.dataset.close || ''));
});

// ------------------------------------------------------------------ global wiring

const undoBtn = $('#undoBtn');
undoBtn.addEventListener('click', undo);
$('#computeBtn').addEventListener('click', () => { computeNow(true); flash('R'); });
$('#helpBtn').addEventListener('click', () => $('#help').showModal());
$('#clearHistory').addEventListener('click', () => { history = []; store.set('mm.history', history); renderHistory(); });

const liveBox = $('#live');
liveBox.checked = live;
liveBox.addEventListener('change', () => {
  live = liveBox.checked;
  store.set('mm.live', live);
  if (live) computeNow(false);
});

const themeBtn = $('#themeBtn');
const savedTheme = store.get('mm.theme', null);
if (savedTheme) document.documentElement.dataset.theme = savedTheme;
themeBtn.addEventListener('click', () => {
  const cur = document.documentElement.dataset.theme ||
    (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  const next = cur === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  store.set('mm.theme', next);
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closePicker();
  if (e.altKey && !e.ctrlKey && !e.metaKey) {
    const key = e.key.toUpperCase();
    const k = NAMES.indexOf(key);
    if (k >= 0 && k < mats.length) { e.preventDefault(); loadInto(k, result); }
    else if (key === 'Z') { e.preventDefault(); undo(); }
    return;
  }
  const typing = e.target instanceof HTMLInputElement;
  if (!typing && (e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); computeNow(true); flash('R'); }
  if (!typing && e.key === '?') $('#help').showModal();
});

// ------------------------------------------------------------------ boot

setAngle(angle, false);
renderAll();
renderDims();
renderHistory();
renderResult();
undoBtn.disabled = true;
(async function boot() {
  if (await ping()) computeNow(false);
  else {
    showResultMessage('Cannot reach the C++ engine. Start it with run.bat (see README).', true);
    const retry = setInterval(async () => { if (await ping()) { clearInterval(retry); computeNow(false); } }, 2000);
  }
})();
focusCell(0, 0, 0);
