// Schnelltest der Engine: node test/engine.test.js
const assert = require('assert');
const E = require('../src/engine.js');

function synth(n, seed = 7) {
  let s = seed;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const out = [];
  let p = 100;
  for (let i = 0; i < n; i++) {
    const drift = Math.sin(i / 90) * 0.15;
    const o = p;
    const c = Math.max(1, o * (1 + (drift + (rnd() - 0.5) * 1.6) / 100));
    const h = Math.max(o, c) * (1 + rnd() * 0.006);
    const l = Math.min(o, c) * (1 - rnd() * 0.006);
    out.push({ t: 1700000000 + i * 3600, o, h, l, c, v: 1000 + rnd() * 3000 });
    p = c;
  }
  return out;
}

const c = synth(1500);
const a = E.analyze(c);

// keine NaN
for (const s of a.scores) if (s != null) assert(Number.isFinite(s), 'Score NaN');
assert(a.last && Number.isFinite(a.last.score), 'last fehlt');
assert(a.scores.filter((s) => s != null).length > 1200, 'zu wenige Scores');

// Kausalität: Scores der ersten 1000 Kerzen dürfen sich durch spätere Kerzen nicht ändern
const a2 = E.analyze(c.slice(0, 1000));
for (let i = 0; i < 1000; i++) {
  const x = a.scores[i], y = a2.scores[i];
  assert((x == null && y == null) || Math.abs(x - y) < 1e-9, 'Blick in die Zukunft bei ' + i);
}

// Übergeordneter Zeitrahmen + Backtest
const h4 = E.aggregate(c, 14400);
const ah = E.analyze(h4);
const mapped = E.mapHigher(c, h4, ah.scores, 3600, 14400);
const comb = E.combine(a.scores, mapped);
const bt = E.backtest(c, a.ind, comb);
assert(bt.count > 0, 'keine Trades');
assert(bt.wins + bt.losses === bt.count);
for (const t of bt.trades) if (!t.open) assert(t.exitI > t.i);

const sigs = comb.map(E.signalOf);
console.log('Signale  LONG:', sigs.filter((s) => s === 'LONG').length, ' SHORT:', sigs.filter((s) => s === 'SHORT').length);
console.log('Backtest', { count: bt.count, winRate: bt.winRate.toFixed(2), totalR: bt.totalR.toFixed(1), pf: bt.profitFactor.toFixed(2) });
console.log('Letzter Score', a.last.score.toFixed(1), a.last.factors.slice(0, 4));
const plan = E.tradePlan(c, a.ind, c.length - 1, 1);
assert(plan.sl < plan.entry && plan.tp1 > plan.entry && plan.tp2 > plan.tp1);
console.log('ALLE TESTS OK');

// Großes Geld
const fs1 = E.flowScore({ crypto: { funding: -0.0002, globalRatio: 0.7, topRatio: 1.6, oiChange: 1, priceChange: 0 }, cot: null, insider: { buyers: 3, buyValue: 2e6, sellValue: 1e5, sellers: 1 }, news: [] });
assert(fs1.total > 0 && fs1.total <= 25, 'flowScore bullisch');
const fs2 = E.flowScore({ crypto: null, cot: { commIndex: 90, inverse: true, oi: 1000, specChange: -50 }, insider: null, news: null });
assert(fs2.total < 0, 'inverser COT');
assert(E.flowScore(null).total === 0);
console.log('FLOW-TESTS OK');

const su = E.entrySetup(c, a.ind, c.length - 1, 1);
assert(su.plan.zoneLo < su.plan.zoneHi && su.plan.sl < su.plan.zoneLo && su.plan.tp1 > su.plan.entry);
const sd = E.entrySetup(c, a.ind, c.length - 1, -1);
assert(sd.plan.sl > sd.plan.zoneHi && sd.plan.tp1 < sd.plan.entry);
assert(E.starsFor(72, 'LONG', 'LONG', null) === 5 && E.starsFor(40, 'LONG', 'SHORT', null) === 1);
console.log('EINSTIEG-TESTS OK');
