'use strict';

// Mirrors src/expr.hpp in floating point. Used to validate cells as you type and
// to preview their value; the C++ engine does the real (exact where possible) math.
// Throws when `s` is not a complete, finite expression.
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

// Shortest text for a number at `places` decimals: 1.41421 -> "1.414", 2.5 -> "2.5", -0.0001 -> "0".
function fmt(v, places) {
  const s = v.toFixed(places);
  const t = s.includes('.') ? s.replace(/\.?0+$/, '') : s;
  return t === '-0' ? '0' : t;
}

// Rounds an engine value ("-12/35", "7" or a long decimal) without going through a double.
function roundExact(f, places) {
  const neg = f.startsWith('-'), s = neg ? f.slice(1) : f;
  let [n, d = '1'] = s.split('/');
  const dot = n.indexOf('.');
  if (dot >= 0) { d = `1${'0'.repeat(n.length - dot - 1)}`; n = n.replace('.', ''); }
  const top = BigInt(n) * 10n ** BigInt(places), bottom = BigInt(d);
  let q = top / bottom;
  const r = top % bottom;
  if (r * 2n >= bottom) q += 1n;
  const t = q.toString().padStart(places + 1, '0'), cutAt = t.length - places;
  const text = places ? `${t.slice(0, cutAt)}.${t.slice(cutAt)}`.replace(/\.?0+$/, '') : t;
  return { text: neg && text !== '0' ? `-${text}` : text, exact: r === 0n };
}

// ---- stacked fractions: "(1+2)/4" <-> numerator 1+2, denominator 4

function outside(s) {   // what sits outside any brackets
  let depth = 0, slash = -1, slashes = 0, sum = false;
  for (let q = 0; q < s.length; q++) {
    const c = s[q];
    if (c === '(') depth++;
    else if (c === ')') { if (--depth < 0) return null; }
    else if (depth) continue;
    else if (c === '/') { slashes++; slash = q; }
    else if ((c === '+' || c === '-') && q && !/[/*^]/.test(s[q - 1]) && !/[\d.]e$/.test(s.slice(0, q))) sum = true;
  }
  return depth ? null : { slash, slashes, sum };
}
function wrapped(s) {   // is all of s inside one pair of brackets?
  if (!s.startsWith('(') || !s.endsWith(')')) return false;
  let depth = 0;
  for (let q = 0; q < s.length; q++) {
    if (s[q] === '(') depth++;
    else if (s[q] === ')' && --depth === 0) return q === s.length - 1;
  }
  return false;
}
function closing(s, open) {   // index of the bracket that closes s[open], or -1
  for (let q = open, depth = 0; q < s.length; q++) {
    if (s[q] === '(') depth++;
    else if (s[q] === ')' && --depth === 0) return q;
  }
  return -1;
}
// Where one signed value starting at p ends: 3, -2.5, π, √2, sin(30), (1+2), 2^3 ...
function valueEnd(s, p) {
  while (/[+\-−]/.test(s[p] || '')) p++;
  for (let f; (f = /^(?:√|sqrt|root|cbrt|sin|cos|tan)/.exec(s.slice(p)));) p += f[0].length;
  if (s[p] === '(') { const c = closing(s, p); p = c < 0 ? s.length : c + 1; }
  else p += (/^(?:π|pi|(?:\d+\.?\d*|\.\d+)(?:e[+\-−]?\d+)?)/.exec(s.slice(p)) || [''])[0].length;
  if (s[p] === '°') p++;
  return s[p] === '^' ? valueEnd(s, p + 1) : p;
}
const single = (s) => valueEnd(s, 0) === s.length;

function splitFraction(v) {
  if (!v.includes('/')) return null;
  const o = outside(v);
  if (!o || o.slashes !== 1 || o.sum) return null;
  const n = v.slice(0, o.slash), d = v.slice(o.slash + 1);
  if (!single(d)) return null;
  const bare = (s) => (wrapped(s) ? s.slice(1, -1) : s);
  return { n: bare(n), d: bare(d) };
}
function joinFraction(n, d) {
  const o = outside(n);
  return `${!o || o.sum || o.slashes ? `(${n})` : n}/${single(d) ? d : `(${d})`}`;
}

// ---- powers: how "2^(1/3)" is drawn. For each character its level (0 = on the line, 1 = raised ...)
// and whether it is hidden; for each cursor position its level; and where empty boxes go.
function powers(v) {
  const level = Array(v.length).fill(0), hidden = Array(v.length).fill(false), at = Array(v.length + 1).fill(0), gaps = new Map();
  (function walk(from, to, L) {
    for (let q = from; q <= to; q++) at[q] = L;
    for (let q = from; q < to;) {
      if (v[q] !== '^') { level[q++] = L; continue; }
      hidden[q] = true;
      if (q === from || /[+\-−*×/(]/.test(v[q - 1])) gaps.set(q, L);
      const end = Math.min(to, valueEnd(v, q + 1));
      const close = v[q + 1] === '(' ? closing(v, q + 1) : -2;
      if (close === -1 || (close > 0 && close + 1 >= end)) {   // the brackets only say how far the power goes
        const stop = close < 0 ? to : close;
        hidden[q + 1] = true;
        if (close > 0) hidden[close] = true;
        if (stop === q + 2) gaps.set(stop, L + 1);
        walk(q + 2, stop, L + 1);
        at[q + 1] = L + 1;
        q = close < 0 ? to : close + 1;
        if (close > 0) at[q] = L;
      } else {
        if (end === q + 1) gaps.set(end, L + 1);
        walk(q + 1, end, L + 1);
        q = end;
      }
    }
  })(0, v.length, 0);
  return { level, hidden, at, gaps };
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
