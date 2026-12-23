// Vantage – Markt-Scanner: prüft im Hintergrund Tausende Werte auf dem Tageschart
const fs = require('fs');
const E = require('./src/engine.js');
const U = require('./universe.js');

const DAY = 86400;
const WEEK = 604800;
const MIN = 60000;
const MAX_US = 2600;
const TTL = { crypto: 15 * MIN, fx: 20 * MIN, comm: 20 * MIN, index: 20 * MIN, etf: 180 * MIN, stock: 240 * MIN };
const HOT_TTL = 12 * MIN; // beste Aktien/ETFs öfter nachprüfen
const HOT_N = 90;
const STABLE = /^(USDC|FDUSD|TUSD|USDP|DAI|BUSD|USDE|USD1|USDS|PYUSD|RLUSD|XUSD|BFUSD|USTC|EUR|EURI|AEUR|GBP|TRY|BRL|PAXG|XAUT)USDT$/;

// Montag-basierte Wochenkerzen aus Tageskerzen
function weekly(c) {
  const shift = 4 * DAY; // 1.1.1970 war ein Donnerstag
  return E.aggregate(c.map((x) => ({ ...x, t: x.t - shift })), WEEK).map((x) => ({ ...x, t: x.t + shift }));
}

/** Rechnet einen Wert durch. Ergebnis: null = ungeeignet, sonst kompakter Datensatz. */
function evaluate(item, candles, meta, now = Date.now()) {
  const c = candles.slice(-730);
  if (c.length < 120) return null;
  const last = c.length - 1;
  const x = c[last];
  if (now / 1000 - x.t > 8 * DAY) return null; // kein laufender Handel mehr
  if (!(x.c > 0)) return null;

  if (item.cls === 'stock') {
    const pence = meta.currency === 'GBp' ? 0.01 : 1;
    let turnover = 0;
    for (let i = last - 20; i < last; i++) turnover += c[i].c * c[i].v * pence;
    if (turnover / 20 < 3e6 || x.c * pence < 2) return null; // zu wenig Handel oder Pennystock
  }

  const a = E.analyze(c);
  const wk = weekly(c);
  let mapped = null;
  if (wk.length > 60) mapped = E.mapHigher(c, wk, E.analyze(wk).scores, DAY, WEEK);
  const comb = E.combine(a.scores, mapped);
  const score = comb[last];
  if (score == null || !a.last) return null;
  const atr = a.last.atr;
  if (item.cls !== 'fx' && atr / x.c < 0.002) return null; // bewegt sich praktisch nicht (z. B. Übernahme)

  const signal = E.signalOf(score);
  const out = {
    symbol: item.symbol,
    name: item.name || meta.name || item.symbol,
    cls: item.cls,
    price: x.c,
    currency: meta.currency || '',
    chg: ((x.c - c[last - 1].c) / c[last - 1].c) * 100,
    score,
    signal,
    t: now,
  };
  if (signal === 'NEUTRAL') return out;

  const dir = signal === 'LONG' ? 1 : -1;
  const raw = E.entrySetup(c, a.ind, last, dir);
  // Kurs, Stop und Ziele müssen sinnvoll liegen
  if (!raw || !(raw.plan.sl > 0) || !(raw.plan.tp1 > 0) || (dir > 0 ? x.c <= raw.plan.sl : x.c >= raw.plan.sl)) {
    return { ...out, signal: 'NEUTRAL' };
  }
  const bt = E.backtest(c, a.ind, comb);
  const htf = mapped && mapped[last] != null ? E.signalOf(mapped[last]) : null;
  const reasons = a.last.factors.filter((f) => Math.sign(f.v) === dir).slice(0, 3).map((f) => f.label);
  if (htf === signal) reasons.push(`Wochenchart zeigt ebenfalls ${signal}`);
  return {
    ...out,
    dir,
    stars: E.starsFor(score, signal, htf, bt),
    inZone: raw.inZone,
    distPct: raw.distPct,
    plan: { entry: raw.plan.entry, sl: raw.plan.sl, tp1: raw.plan.tp1, tp2: raw.plan.tp2, risk: raw.plan.risk, zoneLo: raw.plan.zoneLo, zoneHi: raw.plan.zoneHi },
    reasons: reasons.slice(0, 4),
    htf,
    winRate: bt.winRate,
    count: bt.count,
    spark: c.slice(-45).map((k) => Number(k.c.toPrecision(6))),
  };
}

const rankOf = (r) => (r.stars || 0) * 100 + (r.inZone ? 30 : 0) + Math.abs(r.score || 0);

/** Aktien-Kürzel, die Yahoo kennt und die normale, handelbare Aktien sind */
function usable(t) {
  if (!/^[A-Z]{1,5}(-[A-Z])?$/.test(t)) return false; // Vorzugsaktien, Optionsscheine
  if (/^[A-Z]{4}[FY]$/.test(t)) return false; // außerbörsliche Auslandswerte (OTC)
  if (/^[A-Z]{4}[WRU]$/.test(t)) return false; // Warrants, Rechte, Units
  return true;
}

class MarketScanner {
  /** deps: { getJson, yahoo(symbol), secList(), send(patch), file, log, sleep } */
  constructor(deps) {
    this.d = deps;
    this.results = new Map();
    this.dead = new Map(); // Symbole ohne Daten
    this.universe = [];
    this.listAt = 0;
    this.pending = [];
    this.block = { yahoo: 0, binance: 0 };
    this.minBackoff = deps.minBackoff || MIN;
    this.backoff = this.minBackoff;
    this.fails = 0;
    this.nets = { yahoo: null, binance: null };
    this.running = false;
    this.load();
  }

  load() {
    try {
      const j = JSON.parse(fs.readFileSync(this.d.file, 'utf8'));
      const min = Date.now() - 36 * 60 * MIN;
      for (const r of j.results || []) if (r && r.symbol && r.t > min) this.results.set(r.symbol, r);
      for (const [s, t] of j.dead || []) if (t > Date.now() - 7 * DAY * 1000) this.dead.set(s, t);
    } catch (_) { /* erster Start */ }
  }

  save() {
    try {
      const tmp = this.d.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify({ results: [...this.results.values()], dead: [...this.dead] }));
      fs.renameSync(tmp, this.d.file);
    } catch (_) { /* nicht kritisch */ }
  }

  snapshot() {
    return { items: [...this.results.values()].filter((r) => r.signal !== 'NEUTRAL'), status: this.status() };
  }

  status() {
    let done = 0;
    for (const u of this.universe) if (this.results.has(u.symbol) || this.dead.has(u.symbol)) done++;
    const now = Date.now();
    return {
      total: this.universe.length,
      done,
      busy: this.universe.length === 0 || done < this.universe.length,
      yahooPause: this.block.yahoo > now ? this.block.yahoo : 0,
      yahooOk: this.nets.yahoo,
      binanceOk: this.nets.binance,
    };
  }

  push(sym, rec) {
    this.pending.push(rec || { symbol: sym, signal: 'NEUTRAL' });
  }

  flush() {
    const items = this.pending;
    this.pending = [];
    this.d.send({ items, status: this.status() });
  }

  async buildUniverse() {
    const list = U.macro.slice();
    let ok = true;
    try {
      const rows = await this.d.binance('/api/v3/ticker/24hr');
      const recent = Date.now() - 2 * 60 * MIN;
      const coins = rows
        .filter((r) => /^[A-Z0-9]+USDT$/.test(r.symbol) && !STABLE.test(r.symbol) && Number(r.quoteVolume) >= 300000 && r.closeTime > recent)
        .sort((a, b) => Number(b.quoteVolume) - Number(a.quoteVolume));
      for (const r of coins) {
        const base = r.symbol.slice(0, -4);
        list.push({ symbol: base + '-USD', name: base, cls: 'crypto' });
      }
      this.nets.binance = true;
    } catch (_) { this.nets.binance = false; ok = false; }
    list.push(...U.etf);
    let us = U.usFallback;
    try {
      const all = (await this.d.secList()).filter(usable);
      if (all.length > 500) us = all.slice(0, MAX_US).map((symbol) => ({ symbol, cls: 'stock' }));
      else ok = false;
    } catch (_) { ok = false; }
    // große US-Werte zuerst, dann Europa, dann der Rest
    list.push(...us.slice(0, 400), ...U.eu, ...us.slice(400));
    const seen = new Set();
    this.universe = list.filter((u) => !seen.has(u.symbol) && seen.add(u.symbol));
    for (const s of this.results.keys()) if (ok && !seen.has(s)) { this.results.delete(s); this.push(s); }
    // Bei Ausfall einer Liste in 10 Minuten neu versuchen
    this.listAt = ok ? Date.now() : Date.now() - 12 * 60 * MIN + 10 * MIN;
  }

  /** Nächster fälliger Wert für eine Quelle */
  next(source) {
    const now = Date.now();
    if (this.block[source] > now) return null;
    const mine = (u) => (u.cls === 'crypto') === (source === 'binance');
    let best = null;
    let bestScore = -Infinity;
    this.universe.forEach((u, i) => {
      if (!mine(u) || this.busySet.has(u.symbol)) return;
      const dead = this.dead.get(u.symbol);
      if (dead && dead > now - 7 * DAY * 1000) return;
      const r = this.results.get(u.symbol);
      const tried = this.tried.get(u.symbol) || 0;
      if (tried > now - 5 * MIN) return;
      let s;
      if (!r) s = 1e6 - i;
      else {
        const ttl = this.hot.has(u.symbol) ? Math.min(HOT_TTL, TTL[u.cls]) : TTL[u.cls];
        const over = (now - (r.due || r.t)) / ttl;
        if (over < 1) return;
        s = this.hot.has(u.symbol) || u.cls !== 'stock' ? 2e6 + over : over;
      }
      if (s > bestScore) { bestScore = s; best = u; }
    });
    return best;
  }

  async one(u, source) {
    this.busySet.add(u.symbol);
    this.tried.set(u.symbol, Date.now());
    try {
      let d;
      if (source === 'binance') {
        const rows = await this.d.binance(`/api/v3/klines?symbol=${u.symbol.replace('-USD', 'USDT')}&interval=1d&limit=730`);
        d = {
          candles: rows.map((k) => ({ t: Math.floor(k[0] / 1000), o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] })),
          meta: { currency: 'USDT', name: u.name },
        };
      } else d = await this.d.yahoo(u.symbol);
      this.nets[source] = true;
      if (source === 'yahoo') { this.fails = 0; if (this.block.yahoo < Date.now() - 10 * MIN) this.backoff = this.minBackoff; }
      const rec = evaluate(u, d.candles, d.meta || {});
      if (rec) this.results.set(u.symbol, rec);
      else {
        this.results.delete(u.symbol);
        this.dead.set(u.symbol, Date.now());
      }
      this.push(u.symbol, rec);
    } catch (err) {
      const msg = String((err && err.message) || err);
      if (/HTTP 404|No data found|delisted|Keine Daten|HTTP 400|HTTP 422/i.test(msg)) {
        this.nets[source] = true;
        this.dead.set(u.symbol, Date.now());
        this.results.delete(u.symbol);
        this.push(u.symbol);
        return;
      }
      // Abfragelimit oder Verbindungsproblem: Quelle pausieren statt weiter zu drängen
      this.tried.delete(u.symbol);
      const limited = /HTTP (429|418|403|401|999)/.test(msg);
      if (source === 'binance') { this.block.binance = Date.now() + 2 * MIN; this.nets.binance = false; return; }
      this.fails++;
      if (limited || this.fails >= 5) {
        if (this.block.yahoo < Date.now()) {
          this.block.yahoo = Date.now() + this.backoff;
          this.backoff = Math.min(15 * MIN, this.backoff * 2);
          this.fails = 0;
        }
        this.nets.yahoo = false;
      }
    } finally {
      this.busySet.delete(u.symbol);
    }
  }

  refreshHot() {
    this.hot = new Set([...this.results.values()]
      .filter((r) => r.signal !== 'NEUTRAL' && r.cls !== 'crypto')
      .sort((a, b) => rankOf(b) - rankOf(a))
      .slice(0, HOT_N)
      .map((r) => r.symbol));
  }

  async worker(source, delay) {
    for (;;) {
      const u = this.next(source);
      if (!u) { await this.d.sleep(this.d.fast ? 200 : 3000); continue; }
      await this.one(u, source);
      await this.d.sleep(delay);
    }
  }

  async start() {
    if (this.running) return;
    this.running = true;
    this.busySet = new Set();
    this.tried = new Map();
    this.refreshHot();
    await this.buildUniverse();
    this.flush();
    setInterval(() => this.flush(), 1500);
    setInterval(() => this.refreshHot(), 30000);
    setInterval(() => this.save(), 60000);
    setInterval(() => {
      if (Date.now() - this.listAt > 12 * 60 * MIN) { this.listAt = Date.now(); this.buildUniverse().catch(() => {}); }
    }, MIN);
    const fast = this.d.fast;
    // höchstens etwa 4 Abfragen pro Sekunde an Yahoo, 8 an Binance
    for (let i = 0; i < 3; i++) this.worker('yahoo', fast ? 0 : 600).catch(() => {});
    for (let i = 0; i < 3; i++) this.worker('binance', fast ? 0 : 250).catch(() => {});
  }

  /** Alles, was angezeigt wird, sofort neu prüfen */
  refresh() {
    const old = Date.now() - 24 * 60 * MIN;
    let n = 0;
    for (const r of [...this.results.values()].filter((x) => x.signal !== 'NEUTRAL').sort((a, b) => rankOf(b) - rankOf(a))) {
      if (Date.now() - r.t < 2 * MIN) continue;
      this.tried.delete(r.symbol);
      this.hot.add(r.symbol);
      r.due = old;
      if (++n >= 150) break;
    }
    return n;
  }
}

module.exports = { MarketScanner, evaluate, usable, weekly, rankOf };
