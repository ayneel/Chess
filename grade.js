// Turns engine scores into move grades, accuracy and plain-language comments.
import { Chess } from './chess.js';
export const CLS = {
  brilliant: { name: 'Brilliant', is: 'is brilliant', color: '#0c9a9a' },
  great: { name: 'Great', is: 'is a great move', color: '#3f7fd0' },
  best: { name: 'Best', is: 'is the best move', color: '#3c9450' },
  excellent: { name: 'Excellent', is: 'is excellent', color: '#5f9f45' },
  good: { name: 'Good', is: 'is good', color: '#7f9a62' },
  book: { name: 'Book', is: 'is a book move', color: '#9a6b48' },
  forced: { name: 'Forced', is: 'is forced', color: '#86776d' },
  inaccuracy: { name: 'Inaccuracy', is: 'is an inaccuracy', color: '#cf9a12', bad: 1 },
  mistake: { name: 'Mistake', is: 'is a mistake', color: '#e0762a', bad: 1 },
  miss: { name: 'Miss', is: 'is a missed chance', color: '#d9577f', bad: 1 },
  blunder: { name: 'Blunder', is: 'is a blunder', color: '#c62f2f', bad: 1 }
};
export const pieceName = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
const side = c => c === 'w' ? 'White' : 'Black';
const mv = u => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });

// White's winning chances, 0 to 100
export function winW(ev) {
  const l = ev?.l?.[0]; if (!l) return 50;
  if (l.over) return l.over > 0 ? 100 : 0;
  if (l.m !== undefined) return l.m > 0 ? 100 : 0;
  return 100 / (1 + Math.exp(-.00368208 * l.cp));
}
export function evText(ev) {
  const l = ev?.l?.[0]; if (!l) return '';
  if (l.over) return l.over > 0 ? '1-0' : '0-1';
  if (l.m !== undefined) return (l.m > 0 ? '+' : '−') + 'M' + Math.abs(l.m);
  const v = Math.abs(l.cp / 100); return (v < .05 ? '' : l.cp > 0 ? '+' : '−') + v.toFixed(v >= 10 ? 0 : 1);
}
export function sanLine(fen, pv) { const c = new Chess(fen), o = []; try { for (const u of pv) o.push(c.move(mv(u)).san) } catch { } return o }

// Static exchange: most the side to move can win by capturing on sq
function see(c, sq) {
  const t = c.get(sq); if (!t) return 0;
  const caps = c.moves({ verbose: true }).filter(m => m.to === sq && m.captured); if (!caps.length) return 0;
  caps.sort((a, b) => VAL[a.piece] - VAL[b.piece]); c.move(caps[0]);
  const g = Math.max(0, VAL[t.type] - see(c, sq)); c.undo(); return g;
}
// Biggest piece the side to move could take for profit
function hanging(fen) {
  const c = new Chess(fen), them = c.turn() === 'w' ? 'b' : 'w'; let best = { v: 0 };
  for (const p of c.board().flat()) if (p && p.color === them && p.type !== 'k' && p.type !== 'p') { const v = see(c, p.square); if (v > best.v) best = { v, ...p } }
  return best;
}
function forks(m) {
  const c = new Chess(m.after); if (see(c, m.to) > 0) return [];
  const them = m.color === 'w' ? 'b' : 'w', own = VAL[m.promotion || m.piece];
  return c.board().flat().filter(p => p && p.color === them && p.type !== 'p' && c.attackers(p.square, m.color).includes(m.to) && (p.type === 'k' || VAL[p.type] > own || !c.attackers(p.square, them).length));
}
// What a move does, as a verb phrase
export function describe(m) {
  if (m.san.includes('#')) return 'delivers checkmate';
  const f = m.piece === 'k' ? [] : forks(m);
  if (f.length > 1) return `attacks the ${f.sort((a, b) => VAL[b.type] - VAL[a.type]).slice(0, 2).map(p => pieceName[p.type]).join(' and ')} at once`;
  if (m.promotion) return `promotes to a ${pieceName[m.promotion]}`;
  if (m.captured) { const c = new Chess(m.after); return `takes the ${pieceName[m.captured]}` + (m.san.includes('+') ? ' with check' : see(c, m.to) === 0 && VAL[m.captured] >= 3 && !c.attackers(m.to, c.turn()).length ? ' for free' : '') }
  if (m.san.startsWith('O-O')) return 'gets the king to safety';
  if (m.san.includes('+')) return 'gives check';
  const h = hanging(nullTurn(m.before)); if (h.v >= 2 && h.square === m.from) return `saves the ${pieceName[m.piece]}`;
  if ('nb'.includes(m.piece) && m.from[1] === (m.color === 'w' ? '1' : '8')) return `develops the ${pieceName[m.piece]}`;
  return '';
}
function nullTurn(fen) { const p = fen.split(' '); p[1] = p[1] === 'w' ? 'b' : 'w'; p[3] = '-'; const f = p.join(' '); try { new Chess(f); return f } catch { return fen } }
// Net material the side to move wins along an engine line, stopped at a quiet point
function swing(fen, pv) {
  const c = new Chess(fen); let s = 1, net = 0, out = 0;
  try { for (let i = 0; i < Math.min(pv.length, 8); i++) { const m = c.move(mv(pv[i])); if (m.captured) net += s * VAL[m.captured]; if (m.promotion) net += s * (VAL[m.promotion] - 1); s = -s; const n = pv[i + 1] && c.get(pv[i + 1].slice(2, 4)); if (!n) out = net } } catch { }
  return out;
}
const worth = v => v >= 9 ? 'a queen’s worth of material' : v >= 5 ? 'a rook’s worth of material' : v >= 3 ? 'a piece’s worth of material' : v >= 2 ? 'about two pawns’ worth of material' : 'a pawn';
const cap = s => s[0].toUpperCase() + s.slice(1);

export function grade(G, book) {
  const M = [], n = { w: {}, b: {} }; for (const k in CLS) n.w[k] = n.b[k] = 0;
  const W = G.ev.map(winW); let inBook = true, prevLoss = 0;
  G.moves.forEach((m, i) => {
    const s = m.color === 'w' ? 1 : -1, me = x => s > 0 ? x : 100 - x;
    const E = G.ev[i], A = G.ev[i + 1], best = E.l[0]?.pv[0], isBest = best === m.uci;
    const before = me(W[i]), after = me(W[i + 1]), loss = isBest ? 0 : Math.max(0, before - after);
    const second = E.l[1] ? me(winW({ l: [E.l[1]] })) : null;
    const bk = book.get(m.after.split(' ').slice(0, 2).join(' ')); inBook = inBook && bk !== undefined && loss < 8 && !m.san.includes('#');
    const only = new Chess(m.before).moves().length === 1;
    const mateFor = l => l && (l.m !== undefined ? s * l.m > 0 : l.over === s), hadMate = mateFor(E.l[0]), hasMate = mateFor(A.l[0]);
    const h = loss <= 2 && !only ? hanging(m.after) : { v: 0 }, sac = h.v - (m.captured ? VAL[m.captured] : 0) >= 2 && !m.promotion;
    let c;
    if (inBook) c = 'book';
    else if (only) c = 'forced';
    else if (sac && after >= 50 && (second === null || second < 97)) c = 'brilliant';
    else if (m.san.includes('#')) c = 'best';
    else if (isBest && second !== null && before - second >= 12 && before >= 35 && second < 90 && !(m.captured && G.moves[i - 1]?.to === m.to)) c = 'great';
    else if (loss < .5 || isBest) c = 'best';
    else if (loss <= 2) c = 'excellent';
    else if (loss <= 5) c = 'good';
    else if ((prevLoss >= 10 || hadMate) && loss >= 8 && after >= 40 && !hasMate) c = 'miss';
    else if (loss <= 10) c = 'inaccuracy';
    else if (loss <= 20) c = 'mistake';
    else c = 'blunder';
    const g = { c, loss, best, acc: Math.max(0, Math.min(100, 103.1668 * Math.exp(-.04354 * loss) - 2.1669)) };
    let bm = null; if (best) { try { const x = new Chess(m.before); const y = x.move(mv(best)); bm = { ...y, san: y.san, before: m.before, after: x.fen() } } catch { } }
    g.bestSan = bm?.san || ''; const bd = bm ? describe(bm) : '';
    g.why = bd ? `${bm.san} ${bd}.` : '';
    // comment
    const T = [], reply = A.l[0]?.pv?.length ? sanLine(m.after, A.l[0].pv.slice(0, 1))[0] : '', opp = side(m.color === 'w' ? 'b' : 'w'), took = m.captured && G.moves[i - 1]?.captured && G.moves[i - 1].to === m.to, md = took && !m.san.includes('#') ? `takes back on ${m.to}` : describe(m);
    if (c === 'book') T.push(bk ? `This is the ${bk.slice(4)}.` : 'A known opening move.');
    else if (c === 'forced') T.push('It was the only legal move.');
    else if (CLS[c].bad) {
      const lost = swing(m.after, A.l[0].pv) - (m.captured ? VAL[m.captured] : 0), am = A.l[0].m, em = E.l[0].m;
      if (am !== undefined && s * am < 0 && !(em !== undefined && s * em < 0)) T.push(`It lets ${opp} force mate in ${Math.abs(am)}, starting with ${reply}.`);
      else if (hadMate && !hasMate) T.push(`${side(m.color)} had mate in ${Math.abs(em)}.`);
      else if (lost >= 1 && reply) T.push(`After ${reply}, ${opp} comes out ahead by ${worth(lost)}.`);
      else if (c === 'miss' && prevLoss >= 10) T.push(`${opp} had just slipped, and this lets the chance go.`);
      else if (before >= 60 && after < 55) T.push(`It gives up ${side(m.color)}’s advantage.`);
      else if (after < 40 && before >= 45) T.push(`It hands ${opp} the better position.`);
      else T.push(reply ? `${opp}’s best reply is ${reply}.` : '');
      if (bm) T.push(bd && !(hadMate && !hasMate) ? `Better was ${bm.san}, which ${bd}.` : `Better was ${bm.san}.`);
    } else {
      if (c === 'brilliant') T.push(`It gives up the ${pieceName[h.type]} on ${h.square}, and it works.`);
      if (c === 'great') T.push(before >= 60 ? `It was the only move that kept ${side(m.color)}’s advantage.` : 'It was the only move that held the position.');
      if (md && c !== 'brilliant') T.push(`It ${md}.`);
      if (hasMate && A.l[0].m) T.push(`${side(m.color)} now has mate in ${Math.abs(A.l[0].m)}.`);
      if (!isBest && bm && (c === 'good' || c === 'excellent')) T.push(`${bm.san} was slightly stronger.`);
      if (!T.length) T.push(after >= 75 ? `${side(m.color)} is winning.` : after >= 58 ? `${side(m.color)} is better.` : after > 42 ? 'The position stays balanced.' : after > 25 ? `${opp} is better.` : `${opp} is winning.`);
    }
    g.text = T.filter(Boolean).map(cap).join(' ');
    M.push(g); n[m.color][c]++; prevLoss = loss;
  });
  // phases by remaining pieces
  let ph = 0; const P = G.moves.map((m, i) => { const q = m.after.split(' ')[0].replace(/[^nbrqNBRQ]/g, '').length; if (ph < 1 && (q <= 10 || i >= 24 || (M[i].c !== 'book' && i >= 16))) ph = 1; if (q <= 6) ph = 2; return ph });
  const acc = {}, elo = {}, phase = {};
  for (const c of ['w', 'b']) {
    const I = G.moves.map((m, i) => i).filter(i => G.moves[i].color === c); acc[c] = gameAcc(I, M, W);
    phase[c] = [0, 1, 2].map(p => { const J = I.filter(i => P[i] === p); return J.length ? J.reduce((a, i) => a + M[i].acc, 0) / J.length : null });
    elo[c] = I.length >= 10 ? rating(acc[c]) : null;
  }
  const keys = M.map((g, i) => [i + 1, g]).filter(([, g]) => ['blunder', 'mistake', 'miss', 'brilliant', 'great'].includes(g.c)).sort((a, b) => b[1].loss - a[1].loss).map(x => x[0]);
  return { m: M, n, acc, elo, phase, keys };
}
// Mean of a volatility-weighted average and a harmonic average (the method Lichess documents)
function gameAcc(I, M, W) {
  if (!I.length) return 100; const k = Math.max(2, Math.min(8, Math.floor(W.length / 10)));
  const wt = I.map(i => { const a = W.slice(Math.max(0, Math.min(i + 2, W.length) - k), Math.max(k, i + 2)), u = a.reduce((x, y) => x + y, 0) / a.length; return Math.max(.5, Math.min(12, Math.sqrt(a.reduce((x, y) => x + (y - u) ** 2, 0) / a.length))) });
  const S = wt.reduce((a, b) => a + b, 0), wm = I.reduce((a, i, j) => a + M[i].acc * wt[j], 0) / S, hm = I.length / I.reduce((a, i) => a + 1 / Math.max(1, M[i].acc), 0);
  return (wm + hm) / 2;
}
function rating(a) {
  const T = [[0, 100], [40, 250], [55, 500], [65, 800], [75, 1200], [82, 1550], [88, 1900], [93, 2250], [97, 2600], [100, 3000]];
  for (let i = 1; i < T.length; i++) if (a <= T[i][0]) { const [x, y] = T[i - 1], [u, v] = T[i]; return Math.round((y + (v - y) * (a - x) / (u - x)) / 50) * 50 } return 3000;
}
