// Talks UCI to Stockfish running in Web Workers. All scores are stored from White's point of view.
import { Chess } from './chess.js';
const URL_ = 'engine/stockfish-19-lite-single.js';

class Engine {
  constructor(multipv) {
    this.w = new Worker(URL_); this.cb = null; this.dead = false;
    this.ready = new Promise((ok, no) => {
      const t = setTimeout(() => no(Error('engine timeout')), 60000);
      this.w.onerror = e => { clearTimeout(t); this.dead = true; no(Error(e.message || 'engine error')); this.fail?.(Error('engine error')) };
      this.w.onmessage = e => { const s = String(e.data); if (s.startsWith('readyok')) { clearTimeout(t); ok() } else this.cb?.(s) };
    });
    this.ready.catch(() => { });
    for (const c of ['uci', `setoption name MultiPV value ${multipv}`, 'isready']) this.w.postMessage(c);
  }
  async run(fen, nodes, onInfo) {
    await this.ready;
    const over = terminal(fen); if (over) return over;
    const s = fen.split(' ')[1] === 'w' ? 1 : -1, L = []; let d = 0;
    const res = () => ({ d, l: L.filter(Boolean).map(x => ({ ...x })) });
    return new Promise((ok, no) => {
      this.fail = no;
      this.cb = t => {
        if (t.startsWith('bestmove')) { this.cb = null; ok(res()); return }
        const m = t.match(/^info depth (\d+).* multipv (\d+) score (cp|mate) (-?\d+)(?! (?:lower|upper)bound).* pv (.+)$/);
        if (!m || /(lower|upper)bound/.test(t)) return;
        if (m[2] === '1') d = +m[1];
        L[m[2] - 1] = { ...(m[3] === 'cp' ? { cp: s * m[4] } : { m: s * m[4] }), pv: m[5].trim().split(' ').slice(0, 10) };
        onInfo?.(res());
      };
      this.w.postMessage('position fen ' + fen); this.w.postMessage('go nodes ' + nodes);
    });
  }
  stop() { if (this.cb) this.w.postMessage('stop') }
  kill() { this.dead = true; this.w.terminate() }
}
export function terminal(fen) {
  const c = new Chess(fen);
  if (c.isCheckmate()) return { d: 0, l: [{ over: c.turn() === 'w' ? -1 : 1, pv: [] }] };
  if (c.isStalemate() || c.isInsufficientMaterial()) return { d: 0, l: [{ cp: 0, pv: [] }] };
  return null;
}

// Analyse every position of a game with a small pool of workers.
export function analyseGame(fens, nodes) {
  const phone = matchMedia('(pointer:coarse)').matches;
  const size = Math.max(1, Math.min(phone ? 2 : 4, (navigator.hardwareConcurrency || 2) - 1, fens.length));
  const pool = Array.from({ length: size }, () => new Engine(2)); let next = 0, off = false;
  const kill = () => pool.forEach(e => e.kill());
  const job = { onResult() { }, cancel() { off = true; kill() } };
  job.done = Promise.all(pool.map(async e => {
    while (!off && next < fens.length) { const i = next++; const ev = await e.run(fens[i], nodes); if (off) return; job.onResult(i, ev) }
  })).finally(kill);
  return job;
}

// One engine for the reader's own moves; a new request interrupts the last.
export class LiveEngine {
  #e = null; #id = 0; #busy = Promise.resolve();
  stop() { this.#id++; this.#e?.stop() }
  async run(fen, onInfo) {
    const id = ++this.#id; this.#e?.stop(); const prev = this.#busy; let free; this.#busy = new Promise(r => free = r);
    try {
      await prev; if (id !== this.#id) return null;
      if (!this.#e || this.#e.dead) this.#e = new Engine(3);
      let t = 0; const r = await this.#e.run(fen, 700000, ev => { const n = performance.now(); if (id === this.#id && ev.d > 7 && n - t > 250) { t = n; onInfo(ev) } });
      return id === this.#id ? r : null;
    } finally { free() }
  }
}
