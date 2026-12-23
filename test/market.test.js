// Schnelltest des Markt-Scanners mit künstlichen Quellen: node test/market.test.js
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { MarketScanner, evaluate, usable, weekly } = require('../market.js');
const U = require('../universe.js');

const NOW = Date.now();
function synth(seed, vol, n = 500, end = NOW / 1000) {
  let s = (seed * 7919 + 13) * 16807 % 2147483647;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  let p = 40;
  const out = [];
  for (let i = 0; i < n; i++) {
    const o = p;
    p = Math.max(5, o * (1 + (Math.sin(i / 40 + seed * 1.7) * 0.2 + (rnd() + rnd() + rnd() - 1.5) * 2.5) / 100));
    out.push({ t: Math.floor(end) - (n - 1 - i) * 86400, o, h: Math.max(o, p) * (1 + rnd() * 0.012), l: Math.min(o, p) * (1 - rnd() * 0.012), c: p, v: vol });
  }
  return out;
}

const all = [...U.macro, ...U.etf, ...U.eu];
assert.strictEqual(new Set(all.map((x) => x.symbol)).size, all.length, 'doppelte Symbole');
assert(usable('AAPL') && usable('BRK-B') && !usable('BAC-PB') && !usable('SKHYF') && !usable('ABCDW'));
for (const w of weekly(synth(1, 1))) assert.strictEqual(new Date(w.t * 1000).getUTCDay(), 1, 'Woche beginnt nicht am Montag');

const st = { symbol: 'X', cls: 'stock' };
assert.strictEqual(evaluate(st, synth(1, 10), {}), null, 'illiquide Aktie');
assert.strictEqual(evaluate(st, synth(1, 1e7, 500, NOW / 1000 - 20 * 86400), {}), null, 'veraltete Kurse');
let sig = 0;
for (let i = 1; i < 200; i++) {
  const r = evaluate(st, synth(i, 1e7), { currency: 'USD' });
  if (!r || r.signal === 'NEUTRAL') continue;
  sig++;
  const p = r.plan;
  assert(r.dir > 0 ? p.sl < p.zoneLo && p.tp1 > p.zoneHi : p.sl > p.zoneHi && p.tp1 < p.zoneLo, 'Plan unsinnig');
  assert(r.stars >= 1 && r.stars <= 5 && r.reasons.length && r.spark.length === 45);
}
assert(sig > 20, 'zu wenige Signale');

(async () => {
  const file = path.join(os.tmpdir(), 'vantage-markt-test-' + process.pid + '.json');
  let calls = 0;
  let limited = 0;
  const got = new Map();
  const sc = new MarketScanner({
    fast: true, file, minBackoff: 300,
    sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 5))),
    secList: async () => Array.from({ length: 900 }, (_, i) => 'Q' + String.fromCharCode(65 + (i % 26), 65 + ((i / 26) % 26), 65 + ((i / 676) % 26))),
    binance: async (q) => {
      if (q.includes('ticker')) return [{ symbol: 'BTCUSDT', quoteVolume: 1e9, closeTime: NOW }, { symbol: 'USDCUSDT', quoteVolume: 1e9, closeTime: NOW }, { symbol: 'OLDUSDT', quoteVolume: 1e9, closeTime: 1 }];
      return synth(3, 1000).map((c) => [c.t * 1000, c.o, c.h, c.l, c.c, c.v]);
    },
    yahoo: async (s) => {
      calls++;
      if (calls === 50) { limited++; throw new Error('HTTP 429'); }
      if (s === 'SPY') throw new Error('HTTP 404');
      return { candles: synth(calls, 1e7), meta: { currency: 'USD', name: s } };
    },
    send: (p) => p.items.forEach((r) => got.set(r.symbol, r)),
  });
  await sc.start();
  assert(!sc.universe.find((u) => /USDC|OLD/.test(u.symbol)), 'Stablecoin oder toter Coin');
  const t0 = Date.now();
  while (sc.status().busy && Date.now() - t0 < 60000) await new Promise((r) => setTimeout(r, 200));
  const s = sc.status();
  assert.strictEqual(s.done, s.total, `nur ${s.done} von ${s.total}`);
  assert(limited === 1 && sc.dead.has('SPY'), 'Limit/404 falsch behandelt');
  assert(calls < s.total + 5, 'zu viele Abfragen: ' + calls);
  sc.flush();
  const snap = sc.snapshot();
  assert(snap.items.length > 100);
  assert.strictEqual([...got.values()].filter((r) => r.signal !== 'NEUTRAL').length, snap.items.length, 'Anzeige und Scanner verschieden');
  sc.save();
  assert(JSON.parse(fs.readFileSync(file, 'utf8')).results.length > 1000);
  fs.unlinkSync(file);
  console.log(`MARKT-TESTS OK (${s.total} Werte, ${snap.items.length} Einstiege)`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
