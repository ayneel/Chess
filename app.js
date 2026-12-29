import { Chess } from './chess.js';
import { analyseGame, LiveEngine } from './engine.js';
import { CLS, grade, winW, evText, describe, pieceName, sanLine } from './grade.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const key = fen => fen.split(' ').slice(0, 2).join(' ');
const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d } catch { return d } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)) } catch { } }
};

let book = new Map();
let G = null;          // current game: {h, start, moves, ev, r (grades), pgn}
let ply = 0;           // position shown: 0 = start, n = after move n
let vari = null;       // side line: {base, moves:[], ev, retry, verdict}
let flipped = false, sel = null, job = null, timer = null;
const live = new LiveEngine();

/* ---------- PGN ---------- */
function splitGames(text) {
  const t = text.replace(/\r/g, '').replace(/^\uFEFF/, '').trim();
  const parts = t.split(/\n(?=\[Event\s+")/).filter(x => x.trim());
  return parts.length ? parts : [t];
}
function headers(pgn) {
  const h = {};
  for (const m of pgn.matchAll(/^\s*\[(\w+)\s+"((?:[^"\\]|\\.)*)"\]/gm)) h[m[1]] = m[2].replace(/\\(.)/g, '$1');
  return h;
}
function parsePgn(pgn) {
  const h = headers(pgn);
  if (/960|fischer/i.test(h.Variant || '')) throw Error('Chess960 games aren’t supported, only standard chess.');
  if (h.Variant && !/standard|from position/i.test(h.Variant)) throw Error(`${h.Variant} games aren’t supported, only standard chess.`);
  const body = pgn.replace(/^\s*\[\w+\s+"(?:[^"\\]|\\.)*"\]\s*$/gm, ' ').replace(/^%.*$/gm, ' ');
  const c = new Chess();
  if (h.FEN) { try { c.load(h.FEN) } catch { throw Error('The starting position (FEN) in this PGN isn’t valid.') } }
  const start = c.fen(), moves = [];
  let depth = 0;
  for (const m of body.matchAll(/\{([^}]*)\}|;[^\n]*|([()])|\$\d+|(1-0|0-1|1\/2-1\/2|\*)|(\d+\s*\.+)|([^\s(){};]+)/g)) {
    if (m[1] !== undefined) {
      const k = m[1].match(/%clk\s+([\d:.]+)/);
      if (k && !depth && moves.length) moves.at(-1).clk = k[1].replace(/^0:(?=\d\d:)/, '');
    } else if (m[2]) depth = Math.max(0, depth + (m[2] === '(' ? 1 : -1));
    else if (depth) continue;
    else if (m[3]) { h.Result ??= m[3]; }
    else if (m[5]) {
      let s = m[5].replace(/^\.+/, '').replace(/[!?]+$/, '').replace(/e\.?p\.?$/, '');
      if (!s || /^\d+$/.test(s)) continue;
      if (/^[0oO]-[0oO]/.test(s)) s = s.replace(/[0o]/g, 'O');
      let mv; const before = c.fen();
      try { mv = c.move(s) } catch {
        const n = before.split(' ');
        throw Error(moves.length ? `Couldn’t read move ${n[5]}${n[1] === 'w' ? '.' : '…'} ${s.slice(0, 20)}. It isn’t legal in that position.` : 'That doesn’t look like a PGN. Paste the full move list, such as 1. e4 e5 2. Nf3.');
      }
      moves.push({ san: mv.san, uci: mv.from + mv.to + (mv.promotion || ''), from: mv.from, to: mv.to, color: mv.color, piece: mv.piece, captured: mv.captured, promotion: mv.promotion, before, after: c.fen(), n: +before.split(' ')[5] });
    }
  }
  if (!moves.length) throw Error('No moves found. Paste the full PGN, including the moves.');
  return { h, start, moves, ev: [], r: null, pgn };
}

/* ---------- icons and board ---------- */
const GL = { brilliant: '!!', great: '!', inaccuracy: '?!', mistake: '?', blunder: '??' };
const PATH = { best: 'M12 5l2.1 4.6 5 .6-3.7 3.4 1 4.9L12 16l-4.400 2.500 1-4.900L4.900 10.200l5-.6z', excellent: 'M10.300 17.500L5.500 12.700l1.900-1.900 2.900 2.900 6.300-6.300 1.900 1.900z', good: 'M12 7.500a4.500 4.500 0 100 9 4.500 4.500 0 000-9z', book: 'M5 7c3-1 5-.5 6.400.7v10C10 16.600 8 16.300 5 17zM19 7c-3-1-5-.5-6.400.7v10C14 16.600 16 16.300 19 17z', miss: 'M8 6l4 4 4-4 2 2-4 4 4 4-2 2-4-4-4 4-2-2 4-4-4-4z', forced: 'M5 10.500h7V7l7 5-7 5v-3.500H5z' };
function icon(k, s = 22) {
  const c = CLS[k];
  return `<svg class="ic" width="${s}" height="${s}" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="12" fill="${c.color}"/>${GL[k] ? `<text x="12" y="17" text-anchor="middle" font-family="Archivo,Arial,sans-serif" font-weight="800" font-size="14.500" fill="#fff">${GL[k]}</text>` : `<path fill="#fff" d="${PATH[k]}"/>`}</svg>`;
}
const xy = sq => { let x = sq.charCodeAt(0) - 97, y = 8 - sq[1]; return flipped ? [7 - x, 7 - y] : [x, y] };
const at = (el, sq) => { const [x, y] = xy(sq); el.style.transform = `translate(${x * 100}%,${y * 100}%)` };
const board = $('board');
let pcs = [];
function add(cls, sq, html) { const d = document.createElement('div'); d.className = cls; if (html) d.innerHTML = html; if (sq) at(d, sq); board.append(d); return d }

function drawBoard(fen, o) {
  board.querySelectorAll(':scope>:not(.pc)').forEach(e => e.remove());
  const files = flipped ? 'hgfedcba' : 'abcdefgh', ranks = flipped ? '12345678' : '87654321';
  for (let i = 0; i < 8; i++) {
    const r = add('co', files[0] + ranks[i]); r.textContent = ranks[i]; r.style.color = i % 2 ? 'var(--lt)' : 'var(--dk)';
    const f = add('co f', files[i] + ranks[7]); f.textContent = files[i]; f.style.color = i % 2 ? 'var(--dk)' : 'var(--lt)';
    f.style.color = i % 2 ? 'var(--dk)' : 'var(--lt)';
  }
  if (o.last) for (const s of [o.last.from, o.last.to]) add('hl', s).style.background = o.color || '#d9b13b';
  const want = [];
  fen.split(' ')[0].split('/').forEach((row, y) => { let x = 0; for (const ch of row) { if (+ch) x += +ch; else want.push({ t: (ch < 'a' ? 'w' : 'b') + ch.toUpperCase(), sq: 'abcdefgh'[x++] + (8 - y) }) } });
  const next = [], left = pcs.slice();
  const take = f => { const i = left.findIndex(f); return i < 0 ? null : left.splice(i, 1)[0] };
  for (const w of want) { const p = take(p => p.t === w.t && p.sq === w.sq); if (p) { w.el = p.el; next.push(w) } }
  for (const w of want) if (!w.el) {
    const p = take(p => p.t === w.t);
    if (p) w.el = p.el; else { w.el = document.createElement('div'); w.el.className = 'pc ' + w.t; board.append(w.el) }
    next.push(w);
  }
  left.forEach(p => p.el.remove());
  pcs = next; pcs.forEach(p => at(p.el, p.sq));
  if (sel) { add('sel', sel.sq); for (const m of sel.to) add('dot' + (m.captured ? ' x' : ''), m.to) }
  if (o.arrow) {
    const [a, b] = xy(o.arrow.from), [c, d] = xy(o.arrow.to), x1 = a + .5, y1 = b + .5, x2 = c + .5, y2 = d + .5, L = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / L, uy = (y2 - y1) / L, hx = x2 - ux * .42, hy = y2 - uy * .42;
    board.insertAdjacentHTML('beforeend', `<svg class="ar" viewBox="0 0 8 8"><g opacity=".85" fill="${o.arrow.color}" stroke="${o.arrow.color}"><path d="M${x1 + ux * .25} ${y1 + uy * .25}L${hx} ${hy}" stroke-width=".19"/><path stroke="none" d="M${x2} ${y2}L${hx - uy * .26} ${hy + ux * .26}L${hx + uy * .26} ${hy - ux * .26}z"/></g></svg>`);
  }
  if (o.badge) {
    const [x, y] = xy(o.last.to), d = add('bdg', null, icon(o.badge));
    d.style.transform = 'none'; d.style.left = Math.min(94.2, x * 12.5 + 8.6) + '%'; d.style.top = Math.max(.2, y * 12.5 - 1.6) + '%';
  }
}

/* ---------- current position ---------- */
const N = () => G.moves.length;
const curFen = () => vari ? (vari.moves.at(-1)?.after ?? fenAt(vari.base)) : fenAt(ply);
const fenAt = p => p ? G.moves[p - 1].after : G.start;
const curEv = () => vari ? vari.ev : G.ev[ply];
const lastMove = () => vari ? vari.moves.at(-1) || G.moves[vari.base - 1] : G.moves[ply - 1];
const legal = fen => new Chess(fen).moves({ verbose: true });
const toMove = u => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
const sideName = c => c === 'w' ? 'White' : 'Black';

function go(p) { stopRetry(); vari = null; sel = null; live.stop(); ply = Math.max(0, Math.min(N(), p)); render() }
function stopRetry() { if (vari) { vari = null } }
function step(d) {
  if (vari) { if (d < 0 && vari.moves.length && !vari.retry) { vari.moves.pop(); if (!vari.moves.length) return go(vari.base); return evalVari() } if (d < 0) return go(vari.base); return }
  go(ply + d);
}
function play(on) {
  clearInterval(timer); timer = null;
  if (on) { if (!vari && ply === N()) go(0); timer = setInterval(() => { if (vari || ply >= N()) return play(false); go(ply + 1) }, 1100) }
  $('pp').setAttribute('d', on ? 'M6 4h4v16H6zM14 4h4v16h-4z' : 'M7 4l13 8-13 8z');
}

function userMove(m) {
  sel = null; play(false);
  const uci = m.from + m.to + (m.promotion || '');
  if (!vari && ply < N() && G.moves[ply].uci === uci) return go(ply + 1);
  if (!vari) vari = { base: ply, moves: [] };
  if (vari.retry && vari.moves.length) vari.moves = [];
  vari.moves.push({ ...toMove(uci), san: m.san, color: m.color, after: m.after, uci });
  evalVari();
}
async function evalVari() {
  const v = vari, fen = curFen(), len = v.moves.length; v.ev = null; v.verdict = null; render();
  if (v.retry && G.ev[v.base]?.l[0]?.pv[0] === v.moves[0]?.uci) v.verdict = 'best';
  const show = ev => { if (vari === v && v.moves.length === len && curFen() === fen) { v.ev = ev; render() } };
  let ev;
  try { ev = await live.run(fen, show) } catch { if (vari === v) { v.err = true; render() } return }
  if (!ev || vari !== v || curFen() !== fen) return;
  v.ev = ev;
  if (v.retry && v.verdict !== 'best') {
    const s = v.moves[0].color === 'w' ? 1 : -1, loss = s * (winW(G.ev[v.base]) - winW(ev));
    v.verdict = loss <= 5 ? 'good' : 'bad';
  }
  render();
}
function retry(p) { play(false); live.stop(); sel = null; ply = p; vari = { base: p - 1, moves: [], retry: p, ev: null }; flipped = G.moves[p - 1].color === 'b'; render(); board.scrollIntoView({ block: 'nearest' }) }

/* ---------- pointer input ---------- */
let drag = null;
const sqAt = e => { const r = board.getBoundingClientRect(); let x = Math.floor((e.clientX - r.left) / r.width * 8), y = Math.floor((e.clientY - r.top) / r.height * 8); if (x < 0 || y < 0 || x > 7 || y > 7) return null; if (flipped) { x = 7 - x; y = 7 - y } return 'abcdefgh'[x] + (8 - y) };
function tryTo(sq) {
  const c = sel?.to.filter(m => m.to === sq); if (!c?.length) return false;
  if (c[0].promotion) {
    const d = document.createElement('div'); d.id = 'promo';
    d.innerHTML = 'qrbn'.split('').map(p => `<button class="${c[0].color}${p.toUpperCase()}" data-p="${p}" aria-label="Promote to ${pieceName[p]}"></button>`).join('');
    d.addEventListener('pointerdown', e => e.stopPropagation());
    d.onclick = e => { const p = e.target.dataset.p; d.remove(); if (p) userMove(c.find(m => m.promotion === p)); else { sel = null; render() } };
    board.append(d);
  } else userMove(c[0]);
  return true;
}
board.addEventListener('pointerdown', e => {
  if (!G || e.button) return; const sq = sqAt(e); if (!sq) return;
  if (sel && tryTo(sq)) return;
  if (vari?.retry && vari.moves.length) { vari.moves = []; vari.verdict = null; vari.ev = null; live.stop() }
  const same = sel?.sq === sq, to = legal(curFen()).filter(m => m.from === sq);
  sel = to.length && !same ? { sq, to } : null; render();
  if (sel && e.pointerType === 'mouse') { drag = pcs.find(p => p.sq === sq); board.setPointerCapture(e.pointerId) }
});
board.addEventListener('pointermove', e => {
  if (!drag) return; const r = board.getBoundingClientRect(), s = r.width / 8;
  drag.el.classList.add('drag'); drag.el.style.transform = `translate(${e.clientX - r.left - s / 2}px,${e.clientY - r.top - s / 2}px)`;
});
board.addEventListener('pointerup', e => {
  if (!drag) return; const d = drag; drag = null; const moved = d.el.classList.contains('drag'); d.el.classList.remove('drag');
  if (!moved) return; const sq = sqAt(e);
  if (sq && sq !== d.sq && tryTo(sq)) return;
  at(d.el, d.sq);
});

/* ---------- rendering ---------- */
function captured(fen) {
  const v = { p: 1, n: 3, b: 3, r: 5, q: 9 }; let s = 0;
  for (const ch of fen.split(' ')[0]) { const l = ch.toLowerCase(); if (v[l]) s += ch === l ? -v[l] : v[l] } return s;
}
function clockAt(c) { for (let i = ply - 1; i >= 0; i--) if (G.moves[i].color === c && G.moves[i].clk) return G.moves[i].clk; return '' }
function player(el, c) {
  const w = c === 'w', nm = G.h[w ? 'White' : 'Black'], elo = G.h[w ? 'WhiteElo' : 'BlackElo'], m = captured(curFen()) * (w ? 1 : -1), k = clockAt(c);
  el.innerHTML = `<i style="background:${w ? '#fffaf4' : '#3a2a22'}"></i><span class="n">${esc(nm && nm !== '?' ? nm : sideName(c))}${/^\d+$/.test(elo) ? ` <span class="dim">(${elo})</span>` : ''}</span>${m > 0 ? `<span class="cap">+${m}</span>` : ''}${k ? `<span class="clk">${esc(k)}</span>` : ''}${G.r ? `<span class="acc">${k ? '' : ''}${G.r.acc[c].toFixed(1)}%</span>` : ''}`;
}
function render() {
  if (!G) return;
  const ev = curEv(), lm = lastMove(), g = !vari && ply && G.r ? G.r.m[ply - 1] : null, fen = curFen();
  const o = { last: lm };
  if (g) {
    o.badge = g.c; o.color = CLS[g.c].color;
    if (g.best && !['best', 'great', 'brilliant', 'book', 'forced'].includes(g.c)) o.arrow = { ...toMove(g.best), color: CLS.best.color };
  }
  if (vari?.shown) o.arrow = { ...toMove(G.ev[vari.base].l[0].pv[0]), color: CLS.best.color };
  drawBoard(fen, o);
  board.setAttribute('aria-label', `Chess board. ${lm ? `Last move ${lm.san}. ` : ''}${sideName(fen.split(' ')[1])} to move.`);
  player($('pt'), flipped ? 'w' : 'b'); player($('pb'), flipped ? 'b' : 'w');
  const bar = $('bar'), hide = vari?.retry && !vari.moves.length;
  bar.classList.toggle('f', flipped);
  if (ev && !hide) {
    const w = winW(ev); bar.children[0].style.height = Math.max(3, Math.min(97, w)) + '%';
    const s = bar.children[1], up = w >= 50, low = up !== flipped; s.textContent = evText(ev).replace(/^[+−]/, '');
    s.style.cssText = (low ? 'bottom:1px;' : 'top:1px;') + `color:${up ? '#241610' : '#fffaf4'}`;
    bar.setAttribute('aria-label', 'Evaluation ' + evText(ev));
  }
  coach(ev, g); lines(hide ? null : ev, fen); graph();
  for (const b of $('moves').querySelectorAll('button')) {
    const on = !vari && +b.dataset.p === ply; b.setAttribute('aria-current', on);
    if (on) { const m = $('moves'), t = b.offsetTop; if (t < m.scrollTop || t + b.offsetHeight > m.scrollTop + m.clientHeight) m.scrollTop = t - m.clientHeight / 2 }
  }
  let nm = ''; for (let i = vari ? vari.base : ply; i > 0 && !nm; i--) nm = book.get(key(fenAt(i))) || ''; $('opn').textContent = nm || G.h.Opening || '';
}
const num = (m) => `${m.n}${m.color === 'w' ? '.' : '…'} ${m.san}`;
function coach(ev, g) {
  const c = $('coach'), e = `<span class="ev">${ev ? evText(ev) : ''}</span>`; let h;
  if (vari?.retry) {
    const m = G.moves[vari.retry - 1], v = vari.verdict, mv = vari.moves[0];
    if (vari.shown) h = `<div class="hd">${icon('best', 28)}<span>The best move was ${esc(G.r.m[vari.retry - 1].bestSan)}</span></div><p>${esc(G.r.m[vari.retry - 1].why || '')}</p>`;
    else if (!mv) h = `<div class="hd">Find a better move for ${sideName(m.color)}</div><p>The game went ${esc(num(m))}. Play your move on the board.</p>`;
    else if (!v) h = `<div class="hd">Checking ${esc(mv.san)}…</div>`;
    else if (v === 'bad') h = `<div class="hd">${icon('mistake', 28)}<span>${esc(mv.san)} isn’t it</span>${e}</div><p>Tap a piece to try again.</p>`;
    else h = `<div class="hd">${icon(v === 'best' ? 'best' : 'excellent', 28)}<span>${esc(mv.san)} ${v === 'best' ? 'is the best move' : 'works too'}</span>${e}</div>`;
    h += `<div class="row">${!vari.shown && v !== 'best' ? '<button data-a="show">Show answer</button>' : ''}<button data-a="exit">Back to game</button></div>`;
  } else if (vari) {
    const names = vari.moves.map(m => m.san).join(' ');
    h = `<div class="hd"><span>Your line</span>${e}</div><p>${esc(names)}</p>${vari.err ? '<p>The engine couldn’t start, so this line has no evaluation.</p>' : ''}<div class="row"><button data-a="undo">Undo move</button><button data-a="exit">Back to game</button></div>`;
  } else if (!ply) h = `<div class="hd"><span>Starting position</span>${e}</div><p>Step through the game with the arrows, or make your own move on the board to test an idea.</p>`;
  else if (!g) h = `<div class="hd"><span>${esc(num(G.moves[ply - 1]))}</span>${e}</div>`;
  else h = `<div class="hd">${icon(g.c, 28)}<span>${esc(G.moves[ply - 1].san)} ${CLS[g.c].is}</span>${e}</div><p>${esc(g.text)}</p>${CLS[g.c].bad ? `<div class="row"><button data-a="retry">Retry this move</button></div>` : ''}`;
  c.innerHTML = h + '<div id="lines"></div>';
}
let shown = null;
function lines(ev, fen) {
  const el = $('lines'); if (!ev?.l?.length || !ev.l[0].pv.length) { el.hidden = true; return }
  shown = { fen, ev };
  el.innerHTML = ev.l.map((l, i) => { const s = sanLine(fen, l.pv.slice(0, 8)); return `<div><b>${evText({ l: [l] })}</b><span>${s.map((x, j) => `<button data-l="${i}" data-j="${j}">${esc(x)}</button>`).join(' ')}</span></div>` }).join('') + `<div class="dim">Engine depth ${ev.d}</div>`;
}
function graph() {
  const s = $('graph'), W = s.clientWidth, H = 96, n = N(); if (!W) return;
  const X = i => i / n * W, Y = i => H - winW(G.ev[i]) / 100 * H; let d = '', last = null;
  for (let i = 0; i <= n; i++) if (G.ev[i]) { d += (d ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(i).toFixed(1); last = i }
  let h = last === null ? '' : `<path d="${d}L${X(last)} ${H}L${X(G.ev.findIndex(Boolean))} ${H}z" fill="#fffaf4"/>`;
  h += `<path d="M0 ${H / 2}H${W}" stroke="#a9744f"/>`;
  const p = vari ? vari.base : ply; h += `<path d="M${X(p)} 0V${H}" stroke="#3f7fd0" stroke-width="2"/>`;
  if (G.r) G.r.m.forEach((m, i) => { if (['brilliant', 'great', 'mistake', 'miss', 'blunder'].includes(m.c)) h += `<circle cx="${Math.min(W - 5, X(i + 1))}" cy="${Math.max(5, Math.min(H - 5, Y(i + 1)))}" r="4.500" fill="${CLS[m.c].color}" stroke="#fff"/>` });
  s.setAttribute('viewBox', `0 0 ${W} ${H}`); s.innerHTML = h;
}
function moveList() {
  let h = '', prev = null;
  G.moves.forEach((m, i) => {
    if (m.color === 'w' || !i) h += `<span>${m.n}.</span>` + (m.color === 'b' ? '<span></span>' : '');
    h += `<button data-p="${i + 1}">${G.r ? icon(G.r.m[i].c, 18) : ''}${esc(m.san)}</button>`;
  });
  $('moves').innerHTML = h;
}
function report() {
  const R = G.r; $('report').hidden = !R; if (!R) return;
  const nm = c => { const x = G.h[c === 'w' ? 'White' : 'Black']; return x && x !== '?' ? x : sideName(c) };
  const end = new Chess(fenAt(N())), res = G.h.Result;
  const how = end.isCheckmate() ? ' by checkmate' : '';
  const won = end.isCheckmate() ? (end.turn() === 'b' ? 'w' : 'b') : res === '1-0' ? 'w' : res === '0-1' ? 'b' : null;
  $('rt').textContent = won ? `${nm(won)} won${how}` : res === '1/2-1/2' || end.isDraw() ? 'The game was drawn' : 'Game report';
  const big = R.keys[0], meta = [G.h.Event, G.h.Site, (G.h.Date || '').replace(/[.]?[?]+/g, '').replace(/[.]/g, '-')].filter(x => x && !/^[?.]+$/.test(x) && !/^https?:/.test(x));
  $('sum').textContent = [big ? `The biggest swing was ${num(G.moves[big - 1])}, ${CLS[R.m[big - 1].c].is.replace(/^is /, '')}.` : 'Neither side made a serious error.', [...new Set(meta)].join(', ')].filter(Boolean).join(' ');
  $('acc').innerHTML = ['w', 'b'].map(c => `<div><span>${esc(nm(c))}</span><strong>${R.acc[c].toFixed(1)}</strong><span>accuracy</span>${R.elo[c] ? `<span class="sm">Rating about ${R.elo[c]}</span>` : ''}</div>`).join('');
  $('cts').innerHTML = Object.keys(CLS).filter(k => k !== 'forced' || R.n.w[k] + R.n.b[k]).map(k => {
    const b = c => R.n[c][k] ? `<button data-k="${k}" data-c="${c}" aria-label="${sideName(c)}: ${R.n[c][k]} ${CLS[k].name}. Show next">${R.n[c][k]}</button>` : '<em>0</em>';
    return `<div class="ct"><span>${CLS[k].name}</span>${b('w')}${icon(k)}${b('b')}</div>`;
  }).join('') + '<p class="sm dim" style="margin-top:8px">White on the left, Black on the right. Tap a count to jump to those moves. The rating is a rough guess from accuracy, least reliable in short games.</p>';
  const f = x => x == null ? '–' : x.toFixed(0) + '%';
  $('phs').innerHTML = '<div class="ph dim" style="border:0"><span></span><b>White</b><b>Black</b></div>' + ['Opening', 'Middlegame', 'Endgame'].map((p, i) => `<div class="ph"><span>${p}</span><b>${f(R.phase.w[i])}</b><b>${f(R.phase.b[i])}</b></div>`).join('');
  $('keys').innerHTML = R.keys.length ? R.keys.slice(0, 5).sort((a, b) => a - b).map(p => { const m = G.moves[p - 1], g = R.m[p - 1]; return `<div>${icon(g.c, 24)}<button class="g" data-p="${p}"><b>${esc(num(m))}</b><span class="sm dim">${CLS[g.c].bad ? 'Best was ' + esc(g.bestSan) : CLS[g.c].name}</span></button>${CLS[g.c].bad ? `<button data-r="${p}">Retry</button>` : ''}</div>` }).join('') : '<p class="dim">No big swings in this game.</p>';
}

/* ---------- review flow ---------- */
function open(game, ev) {
  job?.cancel(); job = null; play(false); live.stop(); vari = null; sel = null; G = game; ply = 0; flipped = false;
  if (ev) { G.ev = ev; G.r = grade(G, book) }
  $('err').hidden = true; $('prog').hidden = true; moveList(); report(); render();
}
const fail = t => { $('err').textContent = t; $('err').hidden = !t };
async function review(pgn) {
  let g; try { g = parsePgn(pgn) } catch (e) { return fail(e.message) }
  await ready; open(g); collapse(true); scrollTo(0, 0);
  const me = job = analyseGame([g.start, ...g.moves.map(m => m.after)], +$('speed').value);
  const bar = $('prog').querySelector('.t b'); $('prog').hidden = false; $('pmsg').textContent = 'Loading the engine'; bar.style.width = '0';
  let done = 0; me.onResult = (i, ev) => { g.ev[i] = ev; done++; $('pmsg').textContent = `Analysing position ${done} of ${g.moves.length + 1}`; bar.style.width = done / (g.moves.length + 1) * 100 + '%'; if (G === g) { if (i === ply && !vari) render(); else graph() } };
  try { await me.done } catch (e) { if (job === me) { job = null; $('prog').hidden = true; collapse(false); fail('The chess engine couldn’t start in this browser. Try an up-to-date Chrome, Edge, Firefox or Safari.') } return }
  if (job !== me) return; job = null; $('prog').hidden = true;
  g.r = grade(g, book); moveList(); report(); render(); remember(g);
}
function collapse(on) { $('intake').hidden = on; $('again').hidden = !on }
function remember(g) {
  const L = store.get('pm-games', []).filter(x => x.pgn !== g.pgn);
  L.unshift({ pgn: g.pgn, ev: g.ev, t: `${g.h.White && g.h.White !== '?' ? g.h.White : 'White'} – ${g.h.Black && g.h.Black !== '?' ? g.h.Black : 'Black'}` });
  store.set('pm-games', L.slice(0, 5)); recents();
}
function recents() { $('recent').innerHTML = (L => L.length ? '<span class="sm">Recent</span>' + L.map((x, i) => `<button data-i="${i}">${esc(x.t)}</button>`).join('') : '')(store.get('pm-games', [])) }
function annotated() {
  const nag = { brilliant: '$3', great: '$1', inaccuracy: '$6', mistake: '$2', miss: '$2', blunder: '$4' };
  const h = Object.entries(G.h).map(([k, v]) => `[${k} "${v.replace(/(["\\])/g, '\\$1')}"]`).join('\n');
  return h + '\n\n' + G.moves.map((m, i) => { const g = G.r.m[i], l = G.ev[i + 1].l[0]; const e = l.over ? '' : `[%eval ${l.m ? '#' + l.m : (l.cp / 100).toFixed(2)}]`; return `${m.color === 'w' || !i ? m.n + (m.color === 'w' ? '.' : '...') + ' ' : ''}${m.san}${nag[g.c] ? ' ' + nag[g.c] : ''}${e || CLS[g.c].bad ? ` {${e}${CLS[g.c].bad ? ` ${CLS[g.c].name}. Best was ${g.bestSan}.` : ''}}` : ''}${m.color === 'w' && (e || CLS[g.c].bad) && G.moves[i + 1] ? ` ${m.n}...` : ''}` }).join(' ') + ' ' + (G.h.Result || '*');
}

/* ---------- events ---------- */
function start(text) {
  const gs = splitGames(text); fail(''); if (!text.trim()) return fail('Paste a PGN first.');
  if (gs.length > 1) {
    $('pick').hidden = false; $('games').innerHTML = '<option value="">Choose a game</option>' + gs.slice(0, 500).map((g, i) => { const h = headers(g); return `<option value="${i}">${esc(`${h.White || 'White'} – ${h.Black || 'Black'} ${h.Result || ''} ${h.Date || ''}`)}</option>` }).join('');
    $('games').onchange = e => { if (e.target.value) review(gs[+e.target.value]) }; $('games').focus();
  } else { $('pick').hidden = true; review(gs[0]) }
}
$('go').onclick = () => start($('pgn').value);
$('file').onchange = async e => { const f = e.target.files[0]; if (!f) return; $('pgn').value = (await f.text()).slice(0, 3e6); e.target.value = ''; start($('pgn').value) };
$('sample').onclick = () => showSample();
$('again').onclick = () => { collapse(false); $('pgn').value = ''; $('pgn').focus(); scrollTo(0, 0) };
$('stop').onclick = () => { job?.cancel(); job = null; $('prog').hidden = true; collapse(false) };
$('recent').onclick = e => { const b = e.target.closest('button'); if (!b) return; const x = store.get('pm-games', [])[b.dataset.i]; if (x) { open(parsePgn(x.pgn), x.ev); collapse(true); scrollTo(0, 0) } };
const act = { first: () => go(0), prev: () => step(-1), next: () => step(1), last: () => go(N()), play: () => play(!timer), flip: () => { flipped = !flipped; render() }, retry: () => retry(ply), exit: () => go(vari.retry || vari.base), undo: () => step(-1), show: () => { vari.moves = []; vari.shown = true; vari.verdict = null; live.stop(); render() } };
document.addEventListener('click', e => { const a = e.target.closest('[data-a]')?.dataset.a; if (a && G) { if (!['play', 'flip'].includes(a)) play(false); act[a]() } });
$('moves').onclick = e => { const p = e.target.closest('button')?.dataset.p; if (p) { play(false); go(+p) } };
$('side').addEventListener('click', e => {
  const b = e.target.closest('[data-l]'); if (!b || !shown) return; play(false); live.stop();
  const pv = shown.ev.l[b.dataset.l].pv.slice(0, +b.dataset.j + 1), c = new Chess(shown.fen);
  if (!vari || vari.retry) vari = { base: vari ? vari.base : ply, moves: [] };
  for (const u of pv) { const m = c.move(toMove(u)); vari.moves.push({ ...toMove(u), uci: u, san: m.san, color: m.color, after: c.fen() }) }
  evalVari();
});
$('graph').onclick = e => { const r = $('graph').getBoundingClientRect(); play(false); go(Math.round((e.clientX - r.left) / r.width * N())) };
const toBoard = () => $('stage').scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' });
$('keys').onclick = e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.r) retry(+b.dataset.r); else go(+b.dataset.p); toBoard() };
$('cts').onclick = e => { const b = e.target.closest('button'); if (!b) return; const L = G.moves.map((m, i) => i + 1).filter(p => G.moves[p - 1].color === b.dataset.c && G.r.m[p - 1].c === b.dataset.k); go(L.find(p => p > ply) || L[0]); toBoard() };
$('copy').onclick = async () => { try { await navigator.clipboard.writeText(annotated()); $('copied').textContent = 'Copied' } catch { $('copied').textContent = 'Copying is blocked here' } };
document.addEventListener('keydown', e => { if (!G || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName) || e.ctrlKey || e.metaKey || e.altKey) return; const f = { ArrowLeft: 'prev', ArrowRight: 'next', Home: 'first', End: 'last', f: 'flip' }[e.key]; if (f) { e.preventDefault(); play(false); act[f]() } });
const ro = new ResizeObserver(() => G && graph()); ro.observe($('graph'));

let sampleData;
async function showSample() { sampleData ??= await (await fetch('sample.json')).json(); await ready; const g = parsePgn(sampleData.pgn); open(g, sampleData.ev); go(sampleData.ply); $('pick').hidden = true }
const ready = fetch('openings.json').then(r => r.json()).then(a => { book = new Map(a) }).catch(() => { });
recents();
const hot = window.claude?.hot;
hot?.snapshot?.(() => ({ pgn: $('pgn').value }));
const boot = d => { if (d?.pgn) $('pgn').value = d.pgn; showSample().catch(() => fail('')) };
hot?.ready ? hot.ready(boot) : boot(hot?.data);
