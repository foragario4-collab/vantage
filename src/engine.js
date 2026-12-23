/*
 * Vantage – Signal-Engine
 * Indikatoren, Smart-Money-Marktstruktur, Long/Short-Score, Trade-Plan und Backtest.
 * Alle Berechnungen sind kausal (keine Zukunftsdaten), damit der Backtest ehrlich ist.
 */
(function (root) {
  'use strict';

  const LONG_AT = 35;
  const SHORT_AT = -35;
  const STRONG_AT = 60;

  // ---------- Basis-Indikatoren ----------

  function sma(arr, p) {
    const out = new Array(arr.length).fill(null);
    let sum = 0;
    for (let i = 0; i < arr.length; i++) {
      sum += arr[i];
      if (i >= p) sum -= arr[i - p];
      if (i >= p - 1) out[i] = sum / p;
    }
    return out;
  }

  function ema(arr, p) {
    const out = new Array(arr.length).fill(null);
    const k = 2 / (p + 1);
    let start = 0;
    while (start < arr.length && arr[start] == null) start++;
    if (arr.length - start < p) return out;
    let s = 0;
    for (let i = start; i < start + p; i++) s += arr[i];
    let prev = s / p;
    out[start + p - 1] = prev;
    for (let i = start + p; i < arr.length; i++) {
      prev = arr[i] * k + prev * (1 - k);
      out[i] = prev;
    }
    return out;
  }

  function rsi(close, p = 14) {
    const out = new Array(close.length).fill(null);
    if (close.length <= p) return out;
    let g = 0;
    let l = 0;
    for (let i = 1; i <= p; i++) {
      const d = close[i] - close[i - 1];
      if (d > 0) g += d; else l -= d;
    }
    g /= p;
    l /= p;
    out[p] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
    for (let i = p + 1; i < close.length; i++) {
      const d = close[i] - close[i - 1];
      g = (g * (p - 1) + (d > 0 ? d : 0)) / p;
      l = (l * (p - 1) + (d < 0 ? -d : 0)) / p;
      out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l);
    }
    return out;
  }

  function trueRange(c, i) {
    if (i === 0) return c[0].h - c[0].l;
    const pc = c[i - 1].c;
    return Math.max(c[i].h - c[i].l, Math.abs(c[i].h - pc), Math.abs(c[i].l - pc));
  }

  function atr(c, p = 14) {
    const out = new Array(c.length).fill(null);
    if (c.length <= p) return out;
    let s = 0;
    for (let i = 1; i <= p; i++) s += trueRange(c, i);
    let prev = s / p;
    out[p] = prev;
    for (let i = p + 1; i < c.length; i++) {
      prev = (prev * (p - 1) + trueRange(c, i)) / p;
      out[i] = prev;
    }
    return out;
  }

  function adx(c, p = 14) {
    const n = c.length;
    const adxOut = new Array(n).fill(null);
    const pdiOut = new Array(n).fill(null);
    const mdiOut = new Array(n).fill(null);
    if (n <= 2 * p) return { adx: adxOut, pdi: pdiOut, mdi: mdiOut };
    const dx = new Array(n).fill(null);
    let trS = 0;
    let pS = 0;
    let mS = 0;
    for (let i = 1; i < n; i++) {
      const up = c[i].h - c[i - 1].h;
      const dn = c[i - 1].l - c[i].l;
      const pdm = up > dn && up > 0 ? up : 0;
      const mdm = dn > up && dn > 0 ? dn : 0;
      const tr = trueRange(c, i);
      if (i <= p) {
        trS += tr; pS += pdm; mS += mdm;
        if (i < p) continue;
      } else {
        trS = trS - trS / p + tr;
        pS = pS - pS / p + pdm;
        mS = mS - mS / p + mdm;
      }
      const pdi = trS ? (100 * pS) / trS : 0;
      const mdi = trS ? (100 * mS) / trS : 0;
      pdiOut[i] = pdi;
      mdiOut[i] = mdi;
      dx[i] = pdi + mdi ? (100 * Math.abs(pdi - mdi)) / (pdi + mdi) : 0;
    }
    let s = 0;
    for (let i = p; i < 2 * p; i++) s += dx[i];
    let prev = s / p;
    adxOut[2 * p - 1] = prev;
    for (let i = 2 * p; i < n; i++) {
      prev = (prev * (p - 1) + dx[i]) / p;
      adxOut[i] = prev;
    }
    return { adx: adxOut, pdi: pdiOut, mdi: mdiOut };
  }

  function macd(close) {
    const e12 = ema(close, 12);
    const e26 = ema(close, 26);
    const line = close.map((_, i) => (e12[i] != null && e26[i] != null ? e12[i] - e26[i] : null));
    const signal = ema(line, 9);
    const hist = line.map((v, i) => (v != null && signal[i] != null ? v - signal[i] : null));
    return { line, signal, hist };
  }

  function bollinger(close, p = 20, m = 2) {
    const n = close.length;
    const mid = sma(close, p);
    const upper = new Array(n).fill(null);
    const lower = new Array(n).fill(null);
    for (let i = p - 1; i < n; i++) {
      let v = 0;
      for (let j = i - p + 1; j <= i; j++) v += (close[j] - mid[i]) ** 2;
      const sd = Math.sqrt(v / p);
      upper[i] = mid[i] + m * sd;
      lower[i] = mid[i] - m * sd;
    }
    return { mid, upper, lower };
  }

  // ---------- Smart Money: Struktur, Liquidität, Fair Value Gaps ----------

  function smartMoney(c, k = 3) {
    const n = c.length;
    const bias = new Array(n).fill(0);
    const event = new Array(n).fill(null);
    const sweep = new Array(n).fill(0);
    const fvg = new Array(n).fill(0);
    const swingHigh = new Array(n).fill(null);
    const swingLow = new Array(n).fill(null);
    const pivotsH = [];
    const pivotsL = [];
    const activeBull = [];
    const activeBear = [];
    let lastSH = null;
    let lastSL = null;
    let b = 0;

    for (let i = 0; i < n; i++) {
      // Pivot bei p wird erst bei i = p + k bestätigt (kein Blick in die Zukunft)
      const p = i - k;
      if (p >= k) {
        let isH = true;
        let isL = true;
        for (let j = p - k; j <= p + k; j++) {
          if (j === p) continue;
          if (c[j].h >= c[p].h) isH = false;
          if (c[j].l <= c[p].l) isL = false;
        }
        if (isH) { lastSH = { i: p, price: c[p].h, broken: false }; pivotsH.push(lastSH); }
        if (isL) { lastSL = { i: p, price: c[p].l, broken: false }; pivotsL.push(lastSL); }
      }

      const bar = c[i];

      // Liquiditäts-Sweep: Docht über/unter Swing, Schluss wieder zurück
      if (lastSL && !lastSL.broken && bar.l < lastSL.price && bar.c > lastSL.price) sweep[i] = 1;
      else if (lastSH && !lastSH.broken && bar.h > lastSH.price && bar.c < lastSH.price) sweep[i] = -1;

      // Strukturbruch (BOS) bzw. Charakterwechsel (CHoCH) per Schlusskurs
      if (lastSH && !lastSH.broken && bar.c > lastSH.price) {
        lastSH.broken = true;
        event[i] = { type: b === -1 ? 'CHoCH' : 'BOS', dir: 1, level: lastSH.price };
        b = 1;
      } else if (lastSL && !lastSL.broken && bar.c < lastSL.price) {
        lastSL.broken = true;
        event[i] = { type: b === 1 ? 'CHoCH' : 'BOS', dir: -1, level: lastSL.price };
        b = -1;
      }
      bias[i] = b;

      // Fair Value Gaps
      if (i >= 2) {
        if (bar.l > c[i - 2].h) activeBull.push({ top: bar.l, bottom: c[i - 2].h, i });
        if (bar.h < c[i - 2].l) activeBear.push({ top: c[i - 2].l, bottom: bar.h, i });
      }
      for (let j = activeBull.length - 1; j >= 0; j--) if (bar.c < activeBull[j].bottom) activeBull.splice(j, 1);
      for (let j = activeBear.length - 1; j >= 0; j--) if (bar.c > activeBear[j].top) activeBear.splice(j, 1);
      while (activeBull.length > 40) activeBull.shift();
      while (activeBear.length > 40) activeBear.shift();

      let f = 0;
      for (const g of activeBull) {
        if (g.i < i && bar.l <= g.top && bar.c >= g.bottom) { f = 1; break; }
      }
      if (!f) {
        for (const g of activeBear) {
          if (g.i < i && bar.h >= g.bottom && bar.c <= g.top) { f = -1; break; }
        }
      }
      fvg[i] = f;
      swingHigh[i] = lastSH ? lastSH.price : null;
      swingLow[i] = lastSL ? lastSL.price : null;
    }

    return { bias, event, sweep, fvg, swingHigh, swingLow, pivotsH, pivotsL };
  }

  // ---------- Score ----------

  function scoreAt(c, ind, i, detail) {
    const x = c[i];
    const e20 = ind.ema20[i];
    const e50 = ind.ema50[i];
    const e200 = ind.ema200[i];
    const r = ind.rsi[i];
    const a = ind.atr[i];
    const h = ind.macd.hist[i];
    if (e20 == null || e50 == null || r == null || a == null || h == null) return null;

    const f = [];
    const add = (v, label) => { if (v) f.push({ v, label }); };
    const adxV = ind.adx.adx[i];
    const trendMult = adxV == null ? 1 : adxV >= 25 ? 1.3 : adxV < 18 ? 0.7 : 1;
    const s = ind.smc;

    // 1. Trend
    if (e200 != null) {
      if (x.c > e50 && e50 > e200) add(15 * trendMult, 'Aufwärtstrend: Kurs über EMA 50 und EMA 200');
      else if (x.c < e50 && e50 < e200) add(-15 * trendMult, 'Abwärtstrend: Kurs unter EMA 50 und EMA 200');
      else if (x.c > e200) add(5, 'Kurs über EMA 200 – langfristig positiv');
      else add(-5, 'Kurs unter EMA 200 – langfristig negativ');
    } else if (x.c > e50) add(8, 'Kurs über EMA 50');
    else add(-8, 'Kurs unter EMA 50');

    // 2. Momentum
    if (e20 > e50) add(8, 'EMA 20 über EMA 50 – Momentum steigt');
    else add(-8, 'EMA 20 unter EMA 50 – Momentum fällt');

    // 3. Marktstruktur
    if (s.bias[i] === 1) add(15 * trendMult, 'Marktstruktur bullisch – höhere Hochs');
    else if (s.bias[i] === -1) add(-15 * trendMult, 'Marktstruktur bärisch – tiefere Tiefs');
    for (let j = i; j >= Math.max(0, i - 10); j--) {
      const ev = s.event[j];
      if (!ev) continue;
      if (ev.type === 'CHoCH') add(10 * ev.dir, ev.dir > 0 ? 'Trendwechsel nach oben (CHoCH)' : 'Trendwechsel nach unten (CHoCH)');
      else add(5 * ev.dir, ev.dir > 0 ? 'Strukturbruch nach oben (BOS)' : 'Strukturbruch nach unten (BOS)');
      break;
    }

    // 4. RSI
    if (r < 30) add(10, `RSI ${r.toFixed(0)} – überverkauft`);
    else if (r > 70) add(-10, `RSI ${r.toFixed(0)} – überkauft`);
    else if (r >= 55) add(5, `RSI ${r.toFixed(0)} – positives Momentum`);
    else if (r <= 45) add(-5, `RSI ${r.toFixed(0)} – negatives Momentum`);

    // 5. MACD
    const hp = i > 0 ? ind.macd.hist[i - 1] : null;
    if (hp != null) {
      if (h > 0 && hp <= 0) add(10, 'MACD kreuzt nach oben');
      else if (h < 0 && hp >= 0) add(-10, 'MACD kreuzt nach unten');
      else if (h > 0 && h > hp) add(6, 'MACD positiv und steigend');
      else if (h < 0 && h < hp) add(-6, 'MACD negativ und fallend');
    }

    // 6. Liquiditäts-Sweep (letzte 3 Kerzen)
    for (let j = i; j >= Math.max(0, i - 3); j--) {
      if (!s.sweep[j]) continue;
      add(12 * s.sweep[j], s.sweep[j] > 0
        ? 'Liquidität unter Tief abgeholt (Stop-Hunt) – bullisch'
        : 'Liquidität über Hoch abgeholt (Stop-Hunt) – bärisch');
      break;
    }

    // 7. Fair Value Gap
    if (s.fvg[i]) add(6 * s.fvg[i], s.fvg[i] > 0 ? 'Kurs testet bullische Fair Value Gap' : 'Kurs testet bärische Fair Value Gap');

    // 8. Premium / Discount (letzte 50 Kerzen)
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = Math.max(0, i - 49); j <= i; j++) {
      if (c[j].h > hi) hi = c[j].h;
      if (c[j].l < lo) lo = c[j].l;
    }
    if (hi > lo) {
      const pos = (x.c - lo) / (hi - lo);
      if (pos < 0.3) add(6, 'Kurs im Discount-Bereich der Range');
      else if (pos > 0.7) add(-6, 'Kurs im Premium-Bereich der Range');
    }

    // 9. Volumen
    const vs = ind.volSma[i];
    if (vs && x.v > 1.5 * vs) {
      const d = x.c >= x.o ? 1 : -1;
      add(5 * d, d > 0 ? 'Hohes Volumen auf grüner Kerze' : 'Hohes Volumen auf roter Kerze');
    }

    // 10. Bollinger
    const bl = ind.bb.lower[i];
    const bu = ind.bb.upper[i];
    if (bl != null && x.c < bl) add(4, 'Kurs unter unterem Bollinger-Band');
    else if (bu != null && x.c > bu) add(-4, 'Kurs über oberem Bollinger-Band');

    let score = 0;
    for (const q of f) score += q.v;
    score = Math.max(-100, Math.min(100, score));
    if (!detail) return score;

    const factors = f
      .map((q) => ({ v: Math.round(q.v), label: q.label }))
      .filter((q) => q.v !== 0)
      .sort((p1, p2) => Math.abs(p2.v) - Math.abs(p1.v));
    return { score, factors, adx: adxV, rsi: r, atr: a };
  }

  // ---------- Öffentliche Funktionen ----------

  function analyze(c) {
    const close = c.map((x) => x.c);
    const vol = c.map((x) => x.v || 0);
    const ind = {
      ema20: ema(close, 20),
      ema50: ema(close, 50),
      ema200: ema(close, 200),
      rsi: rsi(close, 14),
      atr: atr(c, 14),
      macd: macd(close),
      adx: adx(c, 14),
      bb: bollinger(close, 20, 2),
      volSma: sma(vol, 20),
      smc: smartMoney(c, 3),
    };
    const scores = new Array(c.length).fill(null);
    for (let i = 0; i < c.length; i++) scores[i] = scoreAt(c, ind, i, false);
    const last = c.length ? scoreAt(c, ind, c.length - 1, true) : null;
    return { ind, scores, last };
  }

  // Score des übergeordneten Zeitrahmens auf die Kerzen des Handelszeitrahmens legen.
  // Es zählt nur die zuletzt ABGESCHLOSSENE übergeordnete Kerze.
  function mapHigher(ltf, htf, htfScores, ltfDur, htfDur) {
    const out = new Array(ltf.length).fill(null);
    let j = -1;
    for (let i = 0; i < ltf.length; i++) {
      const closeT = ltf[i].t + ltfDur;
      while (j + 1 < htf.length && htf[j + 1].t + htfDur <= closeT) j++;
      out[i] = j >= 0 ? htfScores[j] : null;
    }
    return out;
  }

  function combine(tfScores, htfMapped) {
    return tfScores.map((s, i) => {
      if (s == null) return null;
      const h = htfMapped ? htfMapped[i] : null;
      return h == null ? s : 0.65 * s + 0.35 * h;
    });
  }

  function signalOf(score) {
    if (score == null) return 'NEUTRAL';
    if (score >= LONG_AT) return 'LONG';
    if (score <= SHORT_AT) return 'SHORT';
    return 'NEUTRAL';
  }

  function strengthOf(score) {
    if (score == null) return '';
    const a = Math.abs(score);
    if (a >= STRONG_AT) return 'Stark';
    if (a >= Math.abs(LONG_AT)) return 'Moderat';
    if (a >= 15) return 'Schwach';
    return 'Kein Vorteil';
  }

  function tradePlan(c, ind, i, dir, entryPrice) {
    const x = c[i];
    const a = ind.atr[i];
    if (!dir || !a) return null;
    const e = entryPrice != null ? entryPrice : x.c;
    let sl;
    if (dir > 0) {
      sl = e - 1.5 * a;
      const sw = ind.smc.swingLow[i];
      if (sw != null && sw < e - 0.8 * a && sw > e - 3 * a) sl = sw - 0.25 * a;
    } else {
      sl = e + 1.5 * a;
      const sw = ind.smc.swingHigh[i];
      if (sw != null && sw > e + 0.8 * a && sw < e + 3 * a) sl = sw + 0.25 * a;
    }
    const risk = Math.abs(e - sl);
    return { dir, entry: e, sl, tp1: e + dir * 1.5 * risk, tp2: e + dir * 3 * risk, risk };
  }

  // Einstiegszone: nicht hinterherlaufen, sondern auf einen kleinen Rücksetzer warten
  function entrySetup(c, ind, i, dir) {
    const x = c[i];
    const a = ind.atr[i];
    if (!dir || !a) return null;
    const e20 = ind.ema20[i];
    let mid;
    if (dir > 0) {
      mid = x.c - 0.5 * a;
      if (e20 != null && e20 <= x.c && e20 > mid) mid = e20;
      if (e20 != null && x.c < e20) mid = x.c;
    } else {
      mid = x.c + 0.5 * a;
      if (e20 != null && e20 >= x.c && e20 < mid) mid = e20;
      if (e20 != null && x.c > e20) mid = x.c;
    }
    const half = 0.25 * a;
    const zoneLo = mid - half;
    const zoneHi = mid + half;
    const inZone = dir > 0 ? x.c <= zoneHi : x.c >= zoneLo;
    const plan = tradePlan(c, ind, i, dir, mid);
    plan.zoneLo = zoneLo;
    plan.zoneHi = zoneHi;
    const dist = dir > 0 ? (x.c - zoneHi) / x.c : (zoneLo - x.c) / x.c;
    return { plan, inZone, distPct: Math.max(0, dist * 100) };
  }

  function starsFor(score, signal, htfSignal, bt) {
    const a = Math.abs(score || 0);
    let s = a >= 70 ? 5 : a >= 55 ? 4 : a >= 45 ? 3 : 2;
    if (htfSignal && htfSignal === signal) s += 1;
    else if (htfSignal && htfSignal !== 'NEUTRAL' && htfSignal !== signal) s -= 1;
    if (bt && bt.count >= 8 && bt.winRate < 0.4) s -= 1;
    return Math.max(1, Math.min(5, s));
  }

  // Jedes neue Signal wird simuliert: Ziel 1 (1,5 R) oder Stop (1 R), max. maxBars Kerzen.
  function backtest(c, ind, comb, maxBars = 48) {
    const trades = [];
    let prevSig = 'NEUTRAL';
    let busyUntil = -1;
    for (let i = 0; i < c.length - 1; i++) {
      const sig = signalOf(comb[i]);
      if (sig !== 'NEUTRAL' && sig !== prevSig && i > busyUntil) {
        const dir = sig === 'LONG' ? 1 : -1;
        const p = tradePlan(c, ind, i, dir);
        if (p && p.risk > 0) {
          let r = null;
          let exitI = null;
          const lastJ = Math.min(c.length - 1, i + maxBars);
          for (let j = i + 1; j <= lastJ; j++) {
            const b = c[j];
            const hitSL = dir > 0 ? b.l <= p.sl : b.h >= p.sl;
            const hitTP = dir > 0 ? b.h >= p.tp1 : b.l <= p.tp1;
            if (hitSL) { r = -1; exitI = j; break; } // konservativ: Stop zuerst
            if (hitTP) { r = 1.5; exitI = j; break; }
          }
          if (r === null) {
            if (lastJ - i < maxBars) {
              trades.push({ i, dir, open: true, plan: p });
              busyUntil = c.length;
            } else {
              r = (dir * (c[lastJ].c - p.entry)) / p.risk;
              exitI = lastJ;
            }
          }
          if (r !== null) {
            trades.push({ i, exitI, dir, r, win: r > 0, plan: p });
            busyUntil = exitI;
          }
        }
      }
      prevSig = sig;
    }
    const closed = trades.filter((t) => !t.open);
    const wins = closed.filter((t) => t.win).length;
    let gp = 0;
    let gl = 0;
    for (const t of closed) {
      if (t.r > 0) gp += t.r; else gl -= t.r;
    }
    return {
      trades,
      count: closed.length,
      wins,
      losses: closed.length - wins,
      winRate: closed.length ? wins / closed.length : null,
      totalR: gp - gl,
      avgR: closed.length ? (gp - gl) / closed.length : null,
      profitFactor: gl > 0 ? gp / gl : gp > 0 ? Infinity : null,
    };
  }

  function aggregate(c, sec) {
    const out = [];
    for (const x of c) {
      const k = Math.floor(x.t / sec) * sec;
      const last = out[out.length - 1];
      if (last && last.t === k) {
        if (x.h > last.h) last.h = x.h;
        if (x.l < last.l) last.l = x.l;
        last.c = x.c;
        last.v += x.v || 0;
      } else {
        out.push({ t: k, o: x.o, h: x.h, l: x.l, c: x.c, v: x.v || 0 });
      }
    }
    return out;
  }


  // ---------- "Großes Geld": öffentlich gemeldete Positionen ----------

  const POS_WORDS = ['surge', 'surges', 'soar', 'soars', 'jump', 'jumps', 'rally', 'rallies', 'gain', 'gains', 'rise', 'rises',
    'rising', 'beat', 'beats', 'record', 'upgrade', 'upgraded', 'upgrades', 'bullish', 'boost', 'boosts', 'strong', 'growth',
    'profit', 'profits', 'outperform', 'rebound', 'rebounds', 'recover', 'recovery', 'breakout', 'approval', 'approved',
    'wins', 'tops', 'climbs', 'climb', 'buyback', 'inflows', 'optimism', 'raises', 'expands', 'partnership'];
  const NEG_WORDS = ['plunge', 'plunges', 'drop', 'drops', 'fall', 'falls', 'falling', 'slump', 'slumps', 'crash', 'crashes',
    'tumble', 'tumbles', 'sink', 'sinks', 'loss', 'losses', 'miss', 'misses', 'downgrade', 'downgraded', 'downgrades',
    'bearish', 'weak', 'weakness', 'lawsuit', 'probe', 'investigation', 'fraud', 'warning', 'warns', 'recession', 'selloff',
    'sell-off', 'decline', 'declines', 'fear', 'fears', 'slide', 'slides', 'bankruptcy', 'layoffs', 'ban', 'hack', 'outflows',
    'slashes', 'cuts', 'tariff', 'tariffs', 'default', 'liquidations', 'liquidated'];

  function headlineScore(title) {
    const words = String(title || '').toLowerCase().match(/[a-z][a-z\-]*/g) || [];
    let p = 0;
    let n = 0;
    for (const w of words) {
      if (POS_WORDS.includes(w)) p++;
      else if (NEG_WORDS.includes(w)) n++;
    }
    return Math.max(-1, Math.min(1, (p - n) / 2));
  }

  function newsSentiment(items) {
    if (!items || !items.length) return null;
    const scored = items.map((x) => ({ ...x, s: headlineScore(x.title) }));
    const avg = scored.reduce((a, x) => a + x.s, 0) / scored.length;
    return { avg, items: scored };
  }

  function flowScore(fl) {
    const f = [];
    const add = (v, label) => { if (v) f.push({ v, label, flow: true }); };
    if (!fl) return { total: 0, factors: f, news: null };

    const k = fl.crypto;
    if (k) {
      if (k.funding != null) {
        const pct = k.funding * 100;
        if (pct >= 0.05) add(-6, 'Hohe Funding Rate – zu viele gehebelte Longs, Long-Squeeze möglich');
        else if (pct <= -0.01) add(6, 'Negative Funding Rate – viele Shorts, Short-Squeeze möglich');
      }
      if (k.globalRatio != null) {
        if (k.globalRatio >= 2.5) add(-5, 'Masse der Trader extrem long (Gegenindikator)');
        else if (k.globalRatio <= 0.8) add(5, 'Masse der Trader extrem short (Gegenindikator)');
      }
      if (k.topRatio != null) {
        if (k.topRatio >= 1.5) add(6, 'Top-Trader (größte Konten) überwiegend long');
        else if (k.topRatio <= 0.8) add(-6, 'Top-Trader (größte Konten) überwiegend short');
      }
      if (k.oiChange != null && k.priceChange != null) {
        if (k.oiChange > 3 && k.priceChange > 1) add(5, 'Open Interest steigt mit dem Kurs – frisches Geld kauft');
        else if (k.oiChange > 3 && k.priceChange < -1) add(-5, 'Open Interest steigt bei fallendem Kurs – neue Shorts');
      }
    }

    const c = fl.cot;
    if (c) {
      const inv = c.inverse ? -1 : 1;
      if (c.commIndex != null) {
        if (c.commIndex >= 80) add(10 * inv, `Profi-Hedger (Commercials) so long wie selten im Jahr – ${inv > 0 ? 'bullisch' : 'bärisch'}`);
        else if (c.commIndex <= 20) add(-10 * inv, `Profi-Hedger (Commercials) so short wie selten im Jahr – ${inv > 0 ? 'bärisch' : 'bullisch'}`);
      }
      if (c.oi > 0 && Math.abs(c.specChange) > 0.02 * c.oi) {
        const d = Math.sign(c.specChange) * inv;
        add(4 * d, `Große Spekulanten (Fonds) bauen ${c.specChange > 0 ? 'Longs' : 'Shorts'} aus – ${d > 0 ? 'bullisch' : 'bärisch'}`);
      }
    }

    const ins = fl.insider;
    if (ins) {
      if (ins.buyers >= 2) add(12, `${ins.buyers} Insider kaufen eigene Aktien (90 Tage)`);
      else if (ins.buyers === 1 && ins.buyValue >= 100000) add(6, 'Ein Insider kauft eigene Aktien (90 Tage)');
      else if (ins.buyers === 0 && ins.sellers >= 4) add(-4, `${ins.sellers} Insider verkaufen, keiner kauft (90 Tage)`);
    }

    const news = newsSentiment(fl.news);
    if (news && news.items.length >= 3) {
      if (news.avg >= 0.25) add(5, 'Nachrichtenlage positiv');
      else if (news.avg <= -0.25) add(-5, 'Nachrichtenlage negativ');
    }

    let total = 0;
    for (const q of f) total += q.v;
    total = Math.max(-25, Math.min(25, total));
    return { total, factors: f, news };
  }

  const Engine = {
    LONG_AT, SHORT_AT, STRONG_AT,
    sma, ema, rsi, atr, adx, macd, bollinger, smartMoney,
    analyze, scoreAt, mapHigher, combine, signalOf, strengthOf, tradePlan, backtest, aggregate,
    flowScore, newsSentiment, headlineScore, entrySetup, starsFor,
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Engine;
  else root.Engine = Engine;
})(typeof window !== 'undefined' ? window : this);
