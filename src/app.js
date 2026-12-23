/* Vantage – Oberfläche und Ablauf */
(function () {
  'use strict';

  const API = window.vantage;
  const E = window.Engine;
  const $ = (id) => document.getElementById(id);

  const TFS = [
    { k: '15m', label: '15 Min', htf: '1h' },
    { k: '1h', label: '1 Std', htf: '4h' },
    { k: '4h', label: '4 Std', htf: '1d' },
    { k: '1d', label: '1 Tag', htf: '1wk' },
  ];
  const TF_LABEL = { '15m': '15 Min', '1h': '1 Std', '4h': '4 Std', '1d': '1 Tag', '1wk': '1 Woche' };
  const DUR = { '15m': 900, '1h': 3600, '4h': 14400, '1d': 86400, '1wk': 604800 };
  const MAX_BARS = 2000;
  const DEFAULT_WL = [
    { symbol: 'BTC-USD', name: 'Bitcoin' },
    { symbol: 'ETH-USD', name: 'Ethereum' },
    { symbol: 'SOL-USD', name: 'Solana' },
    { symbol: 'EURUSD=X', name: 'EUR/USD' },
    { symbol: 'GC=F', name: 'Gold' },
    { symbol: 'CL=F', name: 'Rohöl WTI' },
    { symbol: '^GSPC', name: 'S&P 500' },
    { symbol: '^NDX', name: 'Nasdaq 100' },
    { symbol: '^GDAXI', name: 'DAX' },
    { symbol: 'NVDA', name: 'NVIDIA' },
    { symbol: 'AAPL', name: 'Apple' },
    { symbol: 'TSLA', name: 'Tesla' },
  ];

  const store = {
    get(k, d) {
      try {
        const v = localStorage.getItem('vantage.' + k);
        return v == null ? d : JSON.parse(v);
      } catch (_) {
        return d;
      }
    },
    set(k, v) {
      try { localStorage.setItem('vantage.' + k, JSON.stringify(v)); } catch (_) { /* egal */ }
    },
  };

  const state = {
    wl: store.get('watchlist', DEFAULT_WL),
    active: store.get('active', 'BTC-USD'),
    tf: store.get('tf', '1h'),
    view: 'entry',
    calendar: [],
    scanDone: 0,
    notify: store.get('notify', false),
    acc: store.get('acc', 10000),
    riskPct: store.get('riskPct', 1),
    quotes: {},
    scan: {},
    current: null,
    loadToken: 0,
    scanning: false,
    lastScan: null,
  };
  if (!Array.isArray(state.wl) || !state.wl.length) state.wl = DEFAULT_WL.slice();
  if (!TFS.find((t) => t.k === state.tf)) state.tf = '1h';
  if (!state.wl.find((w) => w.symbol === state.active)) state.active = state.wl[0].symbol;

  // ---------- Formatierung ----------
  const nfCache = {};
  const nf = (d) => nfCache[d] || (nfCache[d] = new Intl.NumberFormat('de-AT', { minimumFractionDigits: d, maximumFractionDigits: d }));
  const decimalsFor = (p) => { const a = Math.abs(p); return a >= 10 ? 2 : a >= 1 ? 4 : 6; };
  function fmtPrice(p, ref) {
    if (p == null || !Number.isFinite(p)) return '—';
    return nf(decimalsFor(ref != null ? ref : p)).format(p);
  }
  function fmtPct(v) {
    if (v == null || !Number.isFinite(v)) return '—';
    return (v > 0 ? '+' : v < 0 ? '−' : '') + nf(2).format(Math.abs(v)) + ' %';
  }
  function fmtNum(v, d) { return v == null || !Number.isFinite(v) ? '—' : nf(d).format(v); }
  function fmtSigned(v) { const r = Math.round(v); return (r > 0 ? '+' : r < 0 ? '−' : '') + Math.abs(r); }
  const pad = (n) => String(n).padStart(2, '0');
  function fmtTime(t, tf, full, coarse) {
    const d = new Date(t * 1000);
    if (tf === '1d' || tf === '1wk') return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${String(d.getFullYear()).slice(2)}`;
    const date = `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.`;
    const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    if (full) return `${date} ${time}`;
    if (coarse) return date;
    return d.getHours() === 0 && d.getMinutes() === 0 ? date : time;
  }
  const clock = (ms) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const pill = (sig, txt) => `<span class="pill ${sig}">${txt || (sig === 'NEUTRAL' ? 'NEUTRAL' : sig)}</span>`;

  // ---------- Chart ----------
  const refPrice = () => (state.current ? state.current.candles[state.current.candles.length - 1].c : null);
  const chart = new window.CandleChart($('chart'), {
    price: (p) => fmtPrice(p, refPrice()),
    time: fmtTime,
  });

  // ---------- Analyse ----------
  async function analyzeSymbol(symbol, tf) {
    const def = TFS.find((x) => x.k === tf);
    const [r1, r2, rf] = await Promise.all([
      API.candles(symbol, tf),
      API.candles(symbol, def.htf),
      API.flow(symbol).catch(() => null),
    ]);
    if (!r1.ok) throw new Error(r1.error || 'Keine Daten');
    let candles = r1.data.candles;
    if (candles.length > MAX_BARS) candles = candles.slice(-MAX_BARS);
    if (candles.length < 60) throw new Error('Zu wenig Kursdaten für diesen Zeitrahmen');

    const a = E.analyze(candles);
    let mapped = null;
    if (r2.ok && r2.data.candles.length > 60) {
      const hc = r2.data.candles.slice(-MAX_BARS);
      const ah = E.analyze(hc);
      mapped = E.mapHigher(candles, hc, ah.scores, DUR[tf], DUR[def.htf]);
    }
    const comb = E.combine(a.scores, mapped);
    const last = candles.length - 1;
    const techScore = comb[last];
    const flowData = rf && rf.ok ? rf.data : null;
    const flow = E.flowScore(flowData);
    const score = techScore == null ? null : Math.max(-100, Math.min(100, techScore + flow.total));
    const signal = E.signalOf(score);
    const dir = signal === 'LONG' ? 1 : signal === 'SHORT' ? -1 : 0;
    const htfScore = mapped ? mapped[last] : null;
    const e50 = a.ind.ema50[last];
    const e200 = a.ind.ema200[last];
    const px = candles[last].c;
    let trend = 'Seitwärts';
    if (e50 != null && e200 != null) {
      if (px > e50 && e50 > e200) trend = 'Aufwärts';
      else if (px < e50 && e50 < e200) trend = 'Abwärts';
    }
    const bt = E.backtest(candles, a.ind, comb);
    const htfSignal = htfScore == null ? null : E.signalOf(htfScore);
    const setup = dir ? buildSetup({ symbol, tf, candles, ind: a.ind, last, dir, signal, score, htfSignal, bt, detail: a.last, flow }) : null;
    return {
      symbol, tf, htf: def.htf,
      setup,
      meta: r1.data.meta,
      candles,
      ind: a.ind,
      detail: a.last,
      score,
      techScore,
      flow,
      flowData,
      signal,
      strength: E.strengthOf(score),
      plan: setup ? setup.plan : null,
      bt,
      htfScore,
      htfSignal,
      trend,
      updated: Date.now(),
    };
  }

  // ---------- Einstieg: Zone, Ampel, Sterne ----------
  const VALID_MS = { '15m': 3600000, '1h': 4 * 3600000, '4h': 16 * 3600000, '1d': 4 * 86400000 };

  function currenciesFor(sym) {
    let m = /^([A-Z]{3})([A-Z]{3})=X$/.exec(sym);
    if (m) return [m[1], m[2]];
    m = /^([A-Z]{3})=X$/.exec(sym);
    if (m) return ['USD', m[1]];
    if (sym === '^GDAXI' || sym === '^STOXX50E' || /\.(DE|PA|AS|MI|VI|MC)$/.test(sym)) return ['EUR'];
    if (sym === '^FTSE' || /\.L$/.test(sym)) return ['GBP'];
    if (sym === '^N225' || /\.T$/.test(sym)) return ['JPY'];
    return ['USD'];
  }

  const TITLE_DE = [
    [/non-farm|nfp/i, 'US-Arbeitsmarktbericht (NFP)'],
    [/core cpi/i, 'Kern-Inflation (CPI)'],
    [/cpi/i, 'Inflationsdaten (CPI)'],
    [/core pce/i, 'Kern-PCE-Inflation'],
    [/ppi/i, 'Erzeugerpreise (PPI)'],
    [/federal funds|fomc statement|fomc economic/i, 'Fed-Zinsentscheid'],
    [/fomc press/i, 'Fed-Pressekonferenz'],
    [/fomc meeting minutes/i, 'Fed-Protokoll'],
    [/main refinancing|ecb monetary/i, 'EZB-Zinsentscheid'],
    [/ecb press/i, 'EZB-Pressekonferenz'],
    [/official bank rate|boe/i, 'BoE-Zinsentscheid'],
    [/boj/i, 'BoJ-Zinsentscheid'],
    [/gdp/i, 'Wirtschaftswachstum (BIP)'],
    [/unemployment rate/i, 'Arbeitslosenquote'],
    [/unemployment claims/i, 'Arbeitslosenanträge'],
    [/retail sales/i, 'Einzelhandelsumsätze'],
    [/ism.*manufacturing|manufacturing pmi/i, 'Einkaufsmanager Industrie (PMI)'],
    [/ism.*services|services pmi/i, 'Einkaufsmanager Dienstleistung (PMI)'],
    [/crude oil inventories/i, 'Öl-Lagerbestände'],
    [/speaks/i, null],
  ];
  function titleDE(t) {
    for (const [re, de] of TITLE_DE) {
      if (re.test(t)) return de || t.replace(/speaks/i, 'spricht');
    }
    return t;
  }

  function fmtWhen(ms) {
    const d = new Date(ms);
    const now = new Date();
    const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
    const diff = Math.round((day(d) - day(now)) / 86400000);
    const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    if (diff === 0) return `heute ${hm}`;
    if (diff === 1) return `morgen ${hm}`;
    return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}. ${hm}`;
  }

  function highEvents(symbol, fromMs, toMs) {
    const cur = currenciesFor(symbol);
    return (state.calendar || [])
      .filter((e) => e.impact === 'High' && cur.includes(e.country) && e.time >= fromMs && e.time <= toMs)
      .sort((a, b) => a.time - b.time);
  }

  function buildSetup(o) {
    const raw = E.entrySetup(o.candles, o.ind, o.last, o.dir);
    if (!raw) return null;
    const now = Date.now();
    const validUntil = now + (VALID_MS[o.tf] || 4 * 3600000);
    const soon = highEvents(o.symbol, now - 15 * 60000, now + 90 * 60000);
    const later = highEvents(o.symbol, now + 90 * 60000, validUntil);
    const stars = E.starsFor(o.score, o.signal, o.htfSignal, o.bt);
    const status = soon.length ? 'stop' : raw.inZone ? 'go' : 'wait';
    const all = (o.detail ? o.detail.factors : []).concat(o.flow ? o.flow.factors : []);
    const reasons = all
      .filter((f) => Math.sign(f.v) === o.dir)
      .sort((a, b) => Math.abs(b.v) - Math.abs(a.v))
      .slice(0, 3)
      .map((f) => f.label);
    if (o.htfSignal === o.signal) reasons.push(`Übergeordneter Zeitrahmen zeigt ebenfalls ${o.signal}`);
    const rank = stars * 100 + (status === 'go' ? 30 : status === 'wait' ? 10 : -1000) + Math.abs(o.score || 0);
    return {
      dir: o.dir,
      signal: o.signal,
      stars,
      status,
      plan: raw.plan,
      inZone: raw.inZone,
      distPct: raw.distPct,
      validUntil,
      danger: soon[0] || null,
      upcoming: later[0] || null,
      reasons: reasons.slice(0, 4),
      price: o.candles[o.last].c,
      rank,
    };
  }

  function keyOf(symbol, tf) { return symbol + '|' + tf; }

  function storeScan(res) {
    const key = keyOf(res.symbol, res.tf);
    const prev = state.scan[key];
    const next = {
      signal: res.signal,
      score: res.score,
      rsi: res.detail ? res.detail.rsi : null,
      trend: res.trend,
      htfSignal: res.htfSignal,
      htfScore: res.htfScore,
      winRate: res.bt.winRate,
      count: res.bt.count,
      flowTotal: res.flow.total,
      hasFlow: !!(res.flowData && (res.flowData.crypto || res.flowData.cot || res.flowData.insider)),
      price: res.candles[res.candles.length - 1].c,
      currency: res.meta.currency || '',
      setup: res.setup,
      updated: res.updated,
    };
    state.scan[key] = next;
    if (prev && prev.signal && prev.signal !== next.signal && next.signal !== 'NEUTRAL') notifySignal(res);
    else if (prev && prev.setup && next.setup && prev.setup.status === 'wait' && next.setup.status === 'go' && prev.signal === next.signal) notifyZone(res);
  }

  function notifyZone(res) {
    if (!state.notify) return;
    const w = state.wl.find((x) => x.symbol === res.symbol);
    const name = (w && w.name) || res.symbol;
    try {
      const n = new Notification(`Jetzt einsteigen – ${name}`, {
        body: `Der Kurs ist in der Einstiegszone für ${res.signal} (${TF_LABEL[res.tf]}).`,
      });
      n.onclick = () => selectSymbol(res.symbol);
    } catch (_) { /* egal */ }
  }

  function notifySignal(res) {
    if (!state.notify) return;
    const w = state.wl.find((x) => x.symbol === res.symbol);
    const name = (w && w.name) || res.symbol;
    try {
      const n = new Notification(`${res.signal} – ${name}`, {
        body: `Neues ${res.signal}-Signal auf ${TF_LABEL[res.tf]} · Score ${fmtSigned(res.score)}`,
        silent: false,
      });
      n.onclick = () => selectSymbol(res.symbol);
    } catch (_) { /* Benachrichtigungen nicht verfügbar */ }
  }

  // ---------- Darstellung: Terminal ----------
  function renderHeader() {
    const w = state.wl.find((x) => x.symbol === state.active);
    const cur = state.current && state.current.symbol === state.active ? state.current : null;
    const q = state.quotes[state.active];
    $('h-name').textContent = (w && w.name) || (cur && cur.meta.name) || state.active || '—';
    const parts = [state.active];
    if (cur) {
      if (cur.meta.exchange) parts.push(cur.meta.exchange);
      if (cur.meta.currency) parts.push(cur.meta.currency);
      parts.push('Quelle: ' + cur.meta.source);
    }
    $('h-sub').textContent = parts.join('  ·  ');
    const price = cur ? cur.candles[cur.candles.length - 1].c : q ? q.price : null;
    $('h-price').textContent = fmtPrice(price);
    const chg = q && q.prevClose && price != null ? ((price - q.prevClose) / q.prevClose) * 100 : null;
    const el = $('h-chg');
    el.textContent = chg == null ? '' : fmtPct(chg) + ' heute';
    el.className = 'chg ' + (chg == null ? '' : chg >= 0 ? 'up' : 'down');
  }

  function renderPlaceholders() {
    $('sig-label').textContent = `Signal · ${TF_LABEL[state.tf]}`;
    $('sig-text').textContent = '—';
    $('sig-text').className = 'sig-text NEUTRAL';
    $('sig-score').textContent = '—';
    $('sig-strength').textContent = 'Wird berechnet …';
    $('gauge-dot').style.left = '50%';
    $('htf-val').textContent = '—';
    $('mix-val').textContent = '—';
    $('flow').innerHTML = '<div class="muted">Wird geladen …</div>';
    $('flow-total').textContent = '';
    $('adx-val').textContent = '—';
    $('rsi-val').textContent = '—';
    $('plan').innerHTML = '<div class="plan-empty">Wird berechnet …</div>';
    $('size-out').textContent = '';
    $('factors').innerHTML = '';
    $('bt').innerHTML = '';
  }

  function renderSignal(cur) {
    $('sig-label').textContent = `Signal · ${TF_LABEL[cur.tf]}`;
    const t = $('sig-text');
    t.textContent = cur.signal;
    t.className = 'sig-text ' + cur.signal;
    $('sig-score').textContent = cur.score == null ? '—' : fmtSigned(cur.score);
    let txt;
    if (cur.score == null) txt = 'Zu wenig Daten';
    else if (cur.signal !== 'NEUTRAL') txt = `${cur.strength === 'Stark' ? 'Starkes' : 'Moderates'} ${cur.signal}-Signal`;
    else if (cur.strength === 'Kein Vorteil') txt = 'Kein klarer Vorteil – abwarten';
    else txt = `Leichte Tendenz nach ${cur.score > 0 ? 'oben' : 'unten'} – noch kein Signal`;
    $('sig-strength').textContent = txt;
    const pos = cur.score == null ? 50 : (cur.score + 100) / 2;
    $('gauge-dot').style.left = Math.max(2, Math.min(98, pos)) + '%';

    $('htf-label').textContent = `Übergeordnet (${TF_LABEL[cur.htf]})`;
    $('htf-val').innerHTML = cur.htfSignal
      ? `${pill(cur.htfSignal)} <span class="muted">${fmtSigned(cur.htfScore)}</span>`
      : '<span class="muted">—</span>';
    $('mix-val').innerHTML = cur.techScore == null ? '—'
      : `<span class="${cur.techScore >= 0 ? 'up' : 'down'}">${fmtSigned(cur.techScore)}</span> <span class="muted">·</span> ` +
        `<span class="${cur.flow.total > 0 ? 'up' : cur.flow.total < 0 ? 'down' : 'muted'}">${fmtSigned(cur.flow.total)}</span>`;
    const adxV = cur.detail ? cur.detail.adx : null;
    $('adx-val').textContent = adxV == null ? '—' : `${Math.round(adxV)} · ${adxV >= 25 ? 'Trendmarkt' : adxV < 18 ? 'Seitwärtsmarkt' : 'Mittel'}`;
    const r = cur.detail ? cur.detail.rsi : null;
    $('rsi-val').textContent = r == null ? '—' : `${Math.round(r)}${r > 70 ? ' · überkauft' : r < 30 ? ' · überverkauft' : ''}`;
  }

  function renderPlan(cur) {
    const el = $('plan');
    const out = $('size-out');
    if (!cur) return;
    const p = cur.plan;
    if (!p) {
      el.innerHTML = '<div class="plan-empty">Aktuell kein Einstieg. Sobald der Score über +35 (Long) oder unter −35 (Short) steigt, erscheint hier der Plan mit Stop und Zielen.</div>';
      out.textContent = '';
      return;
    }
    const rel = (v) => fmtPct(((v - p.entry) / p.entry) * 100);
    const zone = p.zoneLo != null
      ? `<div class="plan-item"><span>Einstiegszone</span><b>${fmtPrice(p.zoneLo, p.entry)} – ${fmtPrice(p.zoneHi, p.entry)}</b></div>`
      : `<div class="plan-item"><span>Einstieg</span><b>${fmtPrice(p.entry)}</b></div>`;
    el.innerHTML = zone + [
      ['Stop-Loss', p.sl, rel(p.sl)],
      ['Ziel 1 · 1,5 R', p.tp1, rel(p.tp1)],
      ['Ziel 2 · 3 R', p.tp2, rel(p.tp2)],
    ].map(([lab, v, s]) => `<div class="plan-item"><span>${lab}</span><b>${fmtPrice(v, p.entry)}</b>${s ? `<small>${s}</small>` : ''}</div>`).join('');

    const acc = Number(state.acc);
    const pct = Number(state.riskPct);
    if (!(acc > 0) || !(pct > 0)) {
      out.textContent = 'Konto und Risiko eingeben, um die Positionsgröße zu berechnen.';
      return;
    }
    const riskAmt = (acc * pct) / 100;
    const units = riskAmt / p.risk;
    const value = units * p.entry;
    const cur$ = esc(cur.meta.currency || '');
    const ud = units >= 100 ? 0 : units >= 1 ? 2 : 4;
    out.innerHTML = `Bei Stop verlierst du <b>${fmtNum(riskAmt, 2)} ${cur$}</b>. Positionsgröße: <b>${fmtNum(units, ud)}</b> Einheiten ` +
      `(≈ ${fmtNum(value, 2)} ${cur$}${value > acc ? ', nur mit Hebel' : ''}).`;
  }

  function renderFactors(cur) {
    const ul = $('factors');
    const all = (cur && cur.detail ? cur.detail.factors : []).concat(cur && cur.flow ? cur.flow.factors : []);
    const f = all.slice().sort((a, b) => Math.abs(b.v) - Math.abs(a.v)).slice(0, 10);
    if (!f.length) {
      ul.innerHTML = '<li class="muted">Keine Daten</li>';
      return;
    }
    ul.innerHTML = f.map((q) => {
      const col = q.v > 0 ? 'var(--green)' : 'var(--red)';
      const w = Math.min(100, (Math.abs(q.v) / 20) * 100);
      return `<li class="factor"><span class="fv ${q.v > 0 ? 'up' : 'down'}">${fmtSigned(q.v)}</span><span class="fl">${esc(q.label)}${q.flow ? ' <em class="tag">Großes Geld</em>' : ''}</span>` +
        `<span class="fb" style="width:${w}%;background:${col};opacity:.55"></span></li>`;
    }).join('');
  }

  function fmtBig(v) {
    if (v == null || !Number.isFinite(v)) return '—';
    const a = Math.abs(v);
    const sign = v < 0 ? '−' : '';
    if (a >= 1e9) return sign + nf(2).format(a / 1e9) + ' Mrd.';
    if (a >= 1e6) return sign + nf(2).format(a / 1e6) + ' Mio.';
    if (a >= 1e4) return sign + nf(0).format(a / 1e3) + ' Tsd.';
    return sign + nf(0).format(a);
  }
  const fmtSignedInt = (v) => (v > 0 ? '+' : v < 0 ? '−' : '') + nf(0).format(Math.abs(v));
  const dateDE = (iso) => (iso && iso.length >= 10 ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : '');
  const cls = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : '');

  function flowSection(title, rows, extra) {
    return `<div class="fsec"><div class="fsec-title">${title}</div>` +
      rows.map(([k, v]) => `<div class="kv"><span>${k}</span><b>${v}</b></div>`).join('') + (extra || '') + '</div>';
  }

  function meter(v) {
    if (v == null) return '—';
    const c = v >= 80 ? 'var(--green)' : v <= 20 ? 'var(--red)' : 'var(--gray)';
    return `<span class="meter"><i style="width:${Math.max(3, v)}%;background:${c}"></i></span><span class="mnum">${Math.round(v)}</span>`;
  }

  function renderFlow(cur) {
    const el = $('flow');
    const d = cur.flowData;
    const tot = $('flow-total');
    tot.textContent = d ? `Beitrag ${fmtSigned(cur.flow.total)}` : '';
    tot.className = 'flow-total ' + cls(cur.flow.total);
    if (!d) {
      el.innerHTML = '<div class="muted">Quellen nicht erreichbar</div>';
      return;
    }
    const parts = [];
    if (d.crypto) {
      const k = d.crypto;
      const ratio = (r, l) => (r == null ? '—' : `${fmtNum(r, 2)}${l != null ? ` <span class="muted">· ${Math.round(l * 100)} % long</span>` : ''}`);
      parts.push(flowSection(`Krypto-Futures · Binance ${esc(k.pair)}`, [
        ['Funding Rate (8 Std)', k.funding == null ? '—' : `<span class="${k.funding * 100 >= 0.05 ? 'down' : k.funding < 0 ? 'up' : ''}">${(k.funding >= 0 ? '+' : '−') + nf(4).format(Math.abs(k.funding * 100))} %</span>`],
        ['Alle Trader Long/Short', ratio(k.globalRatio, k.globalLong)],
        ['Top-Trader Long/Short', ratio(k.topRatio, k.topLong)],
        ['Open Interest 24 Std', k.oiChange == null ? '—' : `<span class="${cls(k.oiChange)}">${fmtPct(k.oiChange)}</span>`],
      ]));
    }
    if (d.cot) {
      const c = d.cot;
      parts.push(flowSection(`COT-Bericht · ${esc(c.name)} · ${dateDE(c.date)}`, [
        ['Fonds / Spekulanten netto', `<span class="${cls(c.specNet)}">${fmtSignedInt(c.specNet)}</span> <span class="muted">(${fmtSignedInt(c.specChange)})</span>`],
        ['Profi-Hedger netto', `<span class="${cls(c.commNet)}">${fmtSignedInt(c.commNet)}</span> <span class="muted">(${fmtSignedInt(c.commChange)})</span>`],
        ['Hedger-Index 1 Jahr', meter(c.commIndex)],
      ], c.inverse ? '<div class="fnote">Der Kontrakt notiert umgekehrt zu diesem Kurs – das ist im Score berücksichtigt.</div>' : ''));
    }
    if (d.insider) {
      const s2 = d.insider;
      const list = s2.recent.length
        ? '<ul class="tx">' + s2.recent.slice(0, 4).map((t) =>
          `<li><span class="${t.code === 'P' ? 'up' : 'down'}">${t.code === 'P' ? 'Kauf' : 'Verkauf'}</span> ` +
          `${esc(t.owner)} <span class="muted">(${esc(t.role)}) · ${dateDE(t.date)} · ${fmtBig(t.value)} $</span></li>`).join('') + '</ul>'
        : '<div class="fnote">Keine Börsenkäufe oder -verkäufe gemeldet.</div>';
      parts.push(flowSection('Insider · SEC-Meldungen 90 Tage', [
        ['Käufe', `<span class="${s2.buyers ? 'up' : 'muted'}">${s2.buyers} ${s2.buyers === 1 ? 'Person' : 'Personen'} · ${fmtBig(s2.buyValue)} $</span>`],
        ['Verkäufe', `<span class="${s2.sellers ? 'down' : 'muted'}">${s2.sellers} ${s2.sellers === 1 ? 'Person' : 'Personen'} · ${fmtBig(s2.sellValue)} $</span>`],
      ], list));
    }
    const news = cur.flow.news;
    if (news && news.items.length) {
      const mood = news.avg >= 0.25 ? ['positiv', 'up'] : news.avg <= -0.25 ? ['negativ', 'down'] : ['neutral', 'muted'];
      const items = news.items.slice(0, 4).map((n) => {
        const dot = n.s > 0 ? 'var(--green)' : n.s < 0 ? 'var(--red)' : 'var(--gray)';
        const t = esc(n.title);
        const title = n.link ? `<a href="${esc(n.link)}" target="_blank">${t}</a>` : t;
        return `<li><i style="background:${dot}"></i><span>${title}<em>${esc(n.publisher)}</em></span></li>`;
      }).join('');
      parts.push(flowSection('Nachrichten', [['Stimmung', `<span class="${mood[1]}">${mood[0]}</span>`]], `<ul class="news">${items}</ul>`));
    }
    if (!d.crypto && !d.cot && !d.insider) {
      parts.unshift('<div class="fnote first">Für diesen Wert gibt es keine öffentlich gemeldeten Positionen der Großen. Bewertet werden Technik und Nachrichten.</div>');
    }
    const errs = Object.keys(d.errors || {});
    if (errs.length) parts.push(`<div class="fnote" title="${esc(errs.map((k) => k + ': ' + d.errors[k]).join(' | '))}">Einige Quellen gerade nicht erreichbar.</div>`);
    el.innerHTML = parts.join('');
  }

  function renderBacktest(cur) {
    const bt = cur.bt;
    const has = bt.count > 0;
    const pf = bt.profitFactor === Infinity ? '∞' : bt.profitFactor == null ? '—' : fmtNum(bt.profitFactor, 2);
    const tot = has ? (bt.totalR >= 0 ? '+' : '−') + fmtNum(Math.abs(bt.totalR), 1) + ' R' : '—';
    $('bt').innerHTML = [
      ['Trefferquote', has ? Math.round(bt.winRate * 100) + ' %' : '—', has ? (bt.winRate >= 0.45 ? 'up' : 'down') : ''],
      ['Signale', String(bt.count), ''],
      ['Profit-Faktor', pf, has ? (bt.profitFactor >= 1 ? 'up' : 'down') : ''],
      ['Ergebnis', tot, has ? (bt.totalR >= 0 ? 'up' : 'down') : ''],
    ].map(([lab, v, cls]) => `<div class="stat"><span>${lab}</span><b class="${cls}">${v}</b></div>`).join('');
  }

  function renderTerminal() {
    renderHeader();
    const cur = state.current && state.current.symbol === state.active && state.current.tf === state.tf ? state.current : null;
    if (!cur) return;
    renderSignal(cur);
    renderPlan(cur);
    renderFlow(cur);
    renderFactors(cur);
    renderBacktest(cur);
  }

  // ---------- Darstellung: Watchlist ----------
  function renderWatchlist() {
    const ul = $('watchlist');
    $('wl-count').textContent = state.wl.length;
    ul.innerHTML = '';
    for (const w of state.wl) {
      const q = state.quotes[w.symbol];
      const s = state.scan[keyOf(w.symbol, state.tf)];
      const chg = q && q.prevClose ? ((q.price - q.prevClose) / q.prevClose) * 100 : null;
      const li = document.createElement('li');
      li.className = 'wl' + (w.symbol === state.active ? ' active' : '');
      li.innerHTML =
        `<div class="wl-name">${esc(w.name)}</div>` +
        `<div class="wl-price">${q ? fmtPrice(q.price) : '—'}</div>` +
        `<div class="wl-sym">${esc(w.symbol)}${s && s.signal ? pill(s.signal, s.signal === 'NEUTRAL' ? '–' : s.signal) : ''}</div>` +
        `<div class="wl-chg ${chg == null ? '' : chg >= 0 ? 'up' : 'down'}">${chg == null ? '' : fmtPct(chg)}</div>` +
        '<button class="wl-del" title="Aus Watchlist entfernen">×</button>';
      li.addEventListener('click', () => selectSymbol(w.symbol));
      li.querySelector('.wl-del').addEventListener('click', (e) => {
        e.stopPropagation();
        removeSymbol(w.symbol);
      });
      ul.appendChild(li);
    }
  }

  // ---------- Darstellung: Scanner ----------
  function renderScanner() {
    const tb = $('scan-body');
    const rank = (r) => (r.s && r.s.score != null ? Math.abs(r.s.score) : -1);
    const rows = state.wl
      .map((w) => ({ w, s: state.scan[keyOf(w.symbol, state.tf)], q: state.quotes[w.symbol] }))
      .sort((a, b) => rank(b) - rank(a));
    tb.innerHTML = rows.map(({ w, s, q }) => {
      const chg = q && q.prevClose ? ((q.price - q.prevClose) / q.prevClose) * 100 : null;
      const price = q ? q.price : s && s.price;
      let sig = '<span class="muted">…</span>';
      let bar = '';
      let rsiTxt = '—';
      let trend = '—';
      let htf = '—';
      let wr = '—';
      let fl = '—';
      if (s && s.error) sig = `<span class="muted" title="${esc(s.error)}">keine Daten</span>`;
      else if (s) {
        sig = pill(s.signal);
        const sc = s.score == null ? 0 : s.score;
        const col = sc >= 0 ? 'var(--green)' : 'var(--red)';
        const left = sc >= 0 ? 50 : 50 + sc / 2;
        bar = `<span class="sbar"><i style="left:${left}%;width:${Math.abs(sc) / 2}%;background:${col}"></i></span><span class="snum ${sc >= 0 ? 'up' : 'down'}">${fmtSigned(sc)}</span>`;
        rsiTxt = s.rsi == null ? '—' : String(Math.round(s.rsi));
        trend = `<span class="${s.trend === 'Aufwärts' ? 'up' : s.trend === 'Abwärts' ? 'down' : 'muted'}">${s.trend}</span>`;
        htf = s.htfSignal ? pill(s.htfSignal) : '—';
        fl = s.hasFlow || s.flowTotal ? `<span class="${s.flowTotal > 0 ? 'up' : s.flowTotal < 0 ? 'down' : 'muted'}">${fmtSigned(s.flowTotal || 0)}</span>` : '<span class="muted">—</span>';
        wr = s.count ? `${Math.round(s.winRate * 100)} % <span class="muted">(${s.count})</span>` : '—';
      }
      return `<tr data-sym="${esc(w.symbol)}">` +
        `<td class="nm"><b>${esc(w.name)}</b><span>${esc(w.symbol)}</span></td>` +
        `<td class="r">${fmtPrice(price)}</td>` +
        `<td class="r ${chg == null ? '' : chg >= 0 ? 'up' : 'down'}">${chg == null ? '—' : fmtPct(chg)}</td>` +
        `<td>${sig}</td><td>${bar}</td><td class="r">${rsiTxt}</td><td>${trend}</td><td>${htf}</td><td class="r">${fl}</td><td class="r">${wr}</td></tr>`;
    }).join('');
    $('scan-sub').textContent = state.scanning
      ? `Scanne ${state.wl.length} Werte auf ${TF_LABEL[state.tf]} …`
      : state.lastScan
        ? `Zeitrahmen ${TF_LABEL[state.tf]} · zuletzt ${clock(state.lastScan)} · automatisch alle 5 Minuten`
        : 'Alle Werte der Watchlist, sortiert nach Signalstärke';
  }

  $('scan-body').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-sym]');
    if (tr) selectSymbol(tr.getAttribute('data-sym'));
  });


  // ---------- Darstellung: Einstieg ----------
  function renderLists(all) {
    if (all || state.view === 'scanner') renderScanner();
    if (all || state.view === 'entry') renderEntry();
  }

  const STATUS_TXT = { go: 'Jetzt einsteigen', wait: 'Auf Rücksetzer warten', stop: 'Finger weg' };
  const starsHtml = (n) => `<span class="stars" title="${n} von 5">${'★'.repeat(n)}<i>${'★'.repeat(5 - n)}</i></span>`;
  const ampel = (st) => `<span class="ampel ${st}"><i></i>${STATUS_TXT[st]}</span>`;

  function entryItems() {
    return state.wl
      .map((w) => ({ w, s: state.scan[keyOf(w.symbol, state.tf)] }))
      .filter((x) => x.s && x.s.setup)
      .sort((a, b) => b.s.setup.rank - a.s.setup.rank);
  }

  function zoneText(su, ref) {
    return `${fmtPrice(su.plan.zoneLo, ref)} – ${fmtPrice(su.plan.zoneHi, ref)}`;
  }

  function sizeText(su, cur) {
    const acc = Number(state.acc);
    const pct = Number(state.riskPct);
    if (!(acc > 0) || !(pct > 0) || !(su.plan.risk > 0)) return '';
    const riskAmt = (acc * pct) / 100;
    const units = riskAmt / su.plan.risk;
    const ud = units >= 100 ? 0 : units >= 1 ? 2 : 4;
    return `Risiko <b>${fmtNum(riskAmt, 0)} ${esc(cur)}</b> → <b>${fmtNum(units, ud)}</b> Einh.`;
  }

  function entryCard({ w, s }, i) {
    const su = s.setup;
    const p = su.plan;
    const ref = su.price;
    const rel = (v) => fmtPct(((v - p.entry) / p.entry) * 100);
    const verb = su.dir > 0 ? 'Kaufen zwischen' : 'Verkaufen (Short) zwischen';
    let where;
    if (su.status === 'stop') where = `Kurs jetzt ${fmtPrice(ref)}`;
    else if (su.inZone) where = `Kurs jetzt ${fmtPrice(ref)} · in der Zone`;
    else where = `Kurs jetzt ${fmtPrice(ref)} · noch ${nf(2).format(su.distPct)} % ${su.dir > 0 ? 'über' : 'unter'} der Zone`;
    let warn = '';
    if (su.danger) warn = `<div class="ec-warn red">${esc(titleDE(su.danger.title))} (${esc(su.danger.country)}) ${fmtWhen(su.danger.time)} – vorher und kurz danach nicht einsteigen.</div>`;
    else if (su.upcoming) warn = `<div class="ec-warn">Achtung: ${esc(titleDE(su.upcoming.title))} (${esc(su.upcoming.country)}) ${fmtWhen(su.upcoming.time)} – starke Bewegung möglich.</div>`;
    return `<div class="card ecard ${su.status}" data-sym="${esc(w.symbol)}">
      <div class="ec-head">
        <div class="ec-rank">${i + 1}</div>
        <div class="ec-title"><b>${esc(w.name)}</b><span>${esc(w.symbol)}</span></div>
        <span class="ec-dir ${su.signal}">${su.signal}</span>
      </div>
      <div class="ec-meta">${starsHtml(su.stars)}${ampel(su.status)}</div>
      <div class="ec-zone"><span>${verb}</span><b>${zoneText(su, ref)}</b><small>${where}</small></div>
      <div class="ec-levels">
        <div><span>Stop</span><b class="down">${fmtPrice(p.sl, ref)}</b><small>${rel(p.sl)}</small></div>
        <div><span>Ziel 1</span><b class="up">${fmtPrice(p.tp1, ref)}</b><small>${rel(p.tp1)}</small></div>
        <div><span>Ziel 2</span><b class="up">${fmtPrice(p.tp2, ref)}</b><small>${rel(p.tp2)}</small></div>
      </div>
      <div class="ec-why"><span>Warum</span><ul>${su.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul></div>
      ${warn}
      <div class="ec-foot"><span>Gültig bis <b>${fmtWhen(su.validUntil)}</b></span><span>${sizeText(su, s.currency)}</span></div>
    </div>`;
  }

  function restRow({ w, s }, i) {
    const su = s.setup;
    return `<div class="rrow" data-sym="${esc(w.symbol)}">
      <div class="ec-rank">${i + 1}</div>
      <div class="nm"><b>${esc(w.name)}</b><span>${esc(w.symbol)}</span></div>
      <div>${pill(su.signal)}</div>
      <div>${starsHtml(su.stars)}</div>
      <div>${ampel(su.status)}</div>
      <div class="zone">${su.dir > 0 ? 'Kaufen' : 'Short'} ${zoneText(su, su.price)}</div>
    </div>`;
  }

  function renderEvents() {
    const el = $('events');
    const now = Date.now();
    const list = (state.calendar || [])
      .filter((e) => e.impact === 'High' && e.time >= now - 15 * 60000 && e.time <= now + 24 * 3600000)
      .sort((a, b) => a.time - b.time)
      .slice(0, 5);
    if (!state.calendarOk) {
      el.innerHTML = `<span class="events-label">Wichtige Termine</span><span class="ev">${state.calendarOk === false ? 'Kalender gerade nicht erreichbar' : 'Wird geladen …'}</span>`;
      return;
    }
    el.innerHTML = '<span class="events-label">Wichtige Termine 24 Std</span>' + (list.length
      ? list.map((e) => `<span class="ev${e.time - now < 90 * 60000 ? ' soon' : ''}"><span class="cc">${esc(e.country)}</span><b>${fmtWhen(e.time)}</b>${esc(titleDE(e.title))}</span>`).join('')
      : '<span class="ev">Keine Termine mit hoher Auswirkung – ruhiges Umfeld</span>');
  }

  function renderEntry() {
    renderEvents();
    const items = entryItems();
    const top = items.filter((x) => x.s.setup.status !== 'stop').slice(0, 3);
    const rest = items.filter((x) => !top.includes(x));
    $('entry-sub').textContent = state.scanning
      ? `Prüfe ${state.scanDone} von ${state.wl.length} Werten auf ${TF_LABEL[state.tf]} …`
      : state.lastScan
        ? `Zeitrahmen ${TF_LABEL[state.tf]} · ${state.wl.length} Werte geprüft um ${clock(state.lastScan).slice(0, 5)} · beste zuerst`
        : 'Wird geprüft …';
    const topEl = $('entry-top');
    const restEl = $('entry-rest');
    if (!top.length) {
      topEl.style.display = 'block';
      topEl.innerHTML = state.scanning || !state.lastScan
        ? '<div class="card empty"><div class="spinner"></div><h3>Suche die besten Einstiege …</h3><p>Alle Werte deiner Watchlist werden gerade geprüft.</p></div>'
        : `<div class="card empty"><div class="big">☕</div><h3>Gerade keine gute Gelegenheit</h3><p>Kein Wert hat im Moment ein klares Signal auf ${TF_LABEL[state.tf]}. Nicht traden ist auch ein Trade – das schützt dein Konto. Nächste Prüfung automatisch in 5 Minuten, oder probier einen anderen Zeitrahmen.</p></div>`;
    } else {
      topEl.style.display = '';
      topEl.innerHTML = top.map(entryCard).join('');
    }
    restEl.innerHTML = rest.length
      ? `<div class="card rest-card"><div class="rest-title">Weitere Kandidaten</div>${rest.map((x, i) => restRow(x, i + top.length)).join('')}</div>`
      : '';
  }

  async function loadCalendar() {
    const r = await API.calendar().catch(() => null);
    state.calendarOk = !!(r && r.ok);
    if (r && r.ok) state.calendar = r.data;
    if (state.view === 'entry') renderEvents();
  }

  // ---------- Laden ----------
  function showOverlay(text, isErr) {
    const o = $('chart-overlay');
    o.classList.remove('hidden');
    o.classList.toggle('err', !!isErr);
    o.querySelector('span').textContent = text;
  }
  function hideOverlay() { $('chart-overlay').classList.add('hidden'); }

  function setLive(ok, msg) {
    const el = $('live');
    el.className = 'live ' + (ok ? 'ok' : 'err');
    el.querySelector('span').textContent = ok ? `Live · ${clock(Date.now())}` : 'Keine Verbindung';
    el.title = ok ? 'Kurse werden automatisch aktualisiert' : msg || '';
  }

  async function loadActive(silent) {
    const symbol = state.active;
    const tf = state.tf;
    if (!symbol) return;
    const token = ++state.loadToken;
    if (!silent) {
      showOverlay('Lade Kursdaten …');
      renderPlaceholders();
    }
    try {
      const res = await analyzeSymbol(symbol, tf);
      if (token !== state.loadToken) return;
      const same = state.current && state.current.symbol === symbol && state.current.tf === tf;
      state.current = res;
      storeScan(res);
      hideOverlay();
      chart.setData({
        candles: res.candles,
        ema20: res.ind.ema20,
        ema50: res.ind.ema50,
        ema200: res.ind.ema200,
        plan: res.plan,
        trades: res.bt.trades,
        tf,
      }, same);
      renderTerminal();
      renderWatchlist();
      renderLists();
      setLive(true);
    } catch (err) {
      if (token !== state.loadToken) return;
      const msg = err && err.message ? err.message : String(err);
      if (!silent || !state.current || state.current.symbol !== symbol) showOverlay('Keine Daten: ' + msg, true);
      setLive(false, msg);
    }
  }

  async function refreshQuotes() {
    const list = state.wl.slice();
    for (let i = 0; i < list.length; i += 4) {
      await Promise.all(list.slice(i, i + 4).map(async (w) => {
        const r = await API.quote(w.symbol);
        if (r.ok) state.quotes[w.symbol] = r.data;
      }));
    }
    renderWatchlist();
    renderHeader();
    renderLists();
  }

  async function runScan() {
    if (state.scanning) return;
    state.scanning = true;
    const tf = state.tf;
    const btn = $('scan-now');
    btn.disabled = true;
    btn.textContent = 'Scanne …';
    renderLists();
    state.scanDone = 0;
    for (const w of state.wl.slice()) {
      if (tf !== state.tf) break;
      state.scanDone++;
      try {
        storeScan(await analyzeSymbol(w.symbol, tf));
      } catch (err) {
        state.scan[keyOf(w.symbol, tf)] = { error: err && err.message ? err.message : String(err) };
      }
      renderWatchlist();
      renderLists();
      await sleep(200);
    }
    state.scanning = false;
    btn.disabled = false;
    btn.textContent = 'Jetzt scannen';
    if (tf === state.tf) state.lastScan = Date.now();
    renderWatchlist();
    renderLists(true);
    if (tf !== state.tf) runScan();
  }

  // ---------- Aktionen ----------
  function selectSymbol(sym) {
    if (state.view !== 'terminal') setView('terminal');
    if (sym === state.active) return;
    state.active = sym;
    store.set('active', sym);
    renderWatchlist();
    renderHeader();
    loadActive(false);
  }

  function addSymbol(item) {
    const symbol = String(item.symbol || '').trim().toUpperCase();
    if (!symbol) return;
    if (!state.wl.find((w) => w.symbol === symbol)) {
      state.wl.push({ symbol, name: item.name || symbol });
      store.set('watchlist', state.wl);
      toast(`${item.name || symbol} hinzugefügt`);
      API.quote(symbol).then((r) => {
        if (r.ok) state.quotes[symbol] = r.data;
        renderWatchlist();
      });
    }
    selectSymbol(symbol);
    renderWatchlist();
  }

  function removeSymbol(sym) {
    if (state.wl.length <= 1) {
      toast('Mindestens ein Wert muss in der Watchlist bleiben');
      return;
    }
    state.wl = state.wl.filter((w) => w.symbol !== sym);
    store.set('watchlist', state.wl);
    if (state.active === sym) {
      state.active = state.wl[0].symbol;
      store.set('active', state.active);
      loadActive(false);
    }
    renderWatchlist();
    renderLists(true);
  }

  function setTf(k) {
    if (k === state.tf) return;
    state.tf = k;
    store.set('tf', k);
    buildSegs();
    renderWatchlist();
    renderLists(true);
    loadActive(false);
    runScan();
  }

  function setView(v) {
    state.view = v;
    document.querySelectorAll('#nav button').forEach((b) => b.classList.toggle('on', b.dataset.view === v));
    $('view-terminal').classList.toggle('hidden', v !== 'terminal');
    $('view-scanner').classList.toggle('hidden', v !== 'scanner');
    $('view-entry').classList.toggle('hidden', v !== 'entry');
    if (v === 'terminal') chart.resize();
    renderLists();
  }

  let toastTimer = null;
  function toast(text) {
    const t = $('toast');
    t.textContent = text;
    t.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.add('hidden'), 2200);
  }

  function buildSegs() {
    for (const id of ['tf', 'tf2', 'tf3']) {
      const el = $(id);
      el.innerHTML = TFS.map((t) => `<button data-tf="${t.k}" class="${t.k === state.tf ? 'on' : ''}">${t.label}</button>`).join('');
    }
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-tf]');
    if (b) setTf(b.dataset.tf);
  });

  document.querySelectorAll('#nav button').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
  $('scan-now').addEventListener('click', () => runScan());
  $('entry-refresh').addEventListener('click', () => runScan());
  $('entry-scroll').addEventListener('click', (e) => {
    const el = e.target.closest('[data-sym]');
    if (el) selectSymbol(el.getAttribute('data-sym'));
  });

  const bell = $('bell');
  function renderBell() {
    bell.classList.toggle('on', !!state.notify);
    bell.title = state.notify ? 'Benachrichtigungen an' : 'Benachrichtigung bei neuem Signal';
  }
  bell.addEventListener('click', async () => {
    state.notify = !state.notify;
    store.set('notify', state.notify);
    if (state.notify && window.Notification && Notification.permission !== 'granted') {
      try { await Notification.requestPermission(); } catch (_) { /* egal */ }
    }
    renderBell();
    toast(state.notify ? 'Du bekommst eine Meldung bei jedem neuen Long/Short-Signal' : 'Benachrichtigungen aus');
  });

  // Positionsgröße
  $('acc').value = state.acc;
  $('riskpct').value = state.riskPct;
  $('acc').addEventListener('input', (e) => {
    state.acc = e.target.value;
    store.set('acc', state.acc);
    renderPlan(state.current);
  });
  $('riskpct').addEventListener('input', (e) => {
    state.riskPct = e.target.value;
    store.set('riskPct', state.riskPct);
    renderPlan(state.current);
  });

  // ---------- Suche ----------
  const input = $('search');
  const resultsEl = $('results');
  let results = [];
  let sel = -1;
  let searchTimer = null;

  function renderResults(error) {
    resultsEl.classList.remove('hidden');
    if (error) {
      resultsEl.innerHTML = `<div class="res-empty">Suche nicht möglich – Enter fügt „${esc(input.value.trim().toUpperCase())}“ direkt hinzu</div>`;
      return;
    }
    if (!results.length) {
      resultsEl.innerHTML = '<div class="res-empty">Nichts gefunden</div>';
      return;
    }
    resultsEl.innerHTML = results.map((r, i) =>
      `<div class="res${i === sel ? ' sel' : ''}" data-i="${i}"><b>${esc(r.symbol)}</b><span>${esc(r.name)}</span><em>${esc(r.type)}${r.exchange ? ' · ' + esc(r.exchange) : ''}</em></div>`
    ).join('');
  }
  function hideResults() {
    resultsEl.classList.add('hidden');
    sel = -1;
  }
  function pick(r) {
    addSymbol(r);
    input.value = '';
    results = [];
    hideResults();
    input.blur();
  }
  input.addEventListener('input', () => {
    clearTimeout(searchTimer);
    const q = input.value.trim();
    if (!q) { results = []; hideResults(); return; }
    searchTimer = setTimeout(async () => {
      const r = await API.search(q);
      if (input.value.trim() !== q) return;
      results = r.ok ? r.data : [];
      sel = results.length ? 0 : -1;
      renderResults(r.ok ? null : r.error);
    }, 220);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && results.length) { e.preventDefault(); sel = (sel + 1) % results.length; renderResults(); }
    else if (e.key === 'ArrowUp' && results.length) { e.preventDefault(); sel = (sel - 1 + results.length) % results.length; renderResults(); }
    else if (e.key === 'Enter') {
      e.preventDefault();
      if (sel >= 0 && results[sel]) pick(results[sel]);
      else if (input.value.trim()) pick({ symbol: input.value.trim(), name: input.value.trim().toUpperCase() });
    } else if (e.key === 'Escape') { input.value = ''; hideResults(); input.blur(); }
  });
  input.addEventListener('blur', () => setTimeout(hideResults, 150));
  resultsEl.addEventListener('mousedown', (e) => {
    const el = e.target.closest('.res');
    if (!el) return;
    e.preventDefault();
    pick(results[Number(el.dataset.i)]);
  });

  // Pfeiltasten wechseln den Wert
  document.addEventListener('keydown', (e) => {
    if (document.activeElement && document.activeElement.tagName === 'INPUT') return;
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const i = state.wl.findIndex((w) => w.symbol === state.active);
    const j = e.key === 'ArrowDown' ? Math.min(state.wl.length - 1, i + 1) : Math.max(0, i - 1);
    if (j !== i) {
      e.preventDefault();
      selectSymbol(state.wl[j].symbol);
    }
  });


  // ---------- Updates ----------
  const verBtn = $('ver');
  let updateDismissed = false;
  function renderUpdate(st) {
    if (!st) return;
    verBtn.textContent = 'v' + (st.current || '');
    verBtn.classList.toggle('new', st.state === 'ready' || st.state === 'downloading');
    const bar = $('update-bar');
    const prog = $('ub-progress');
    const btn = $('ub-btn');
    if (st.state === 'downloading') {
      $('ub-title').textContent = `Update ${st.version || ''} wird geladen`;
      $('ub-sub').textContent = `${st.percent || 0} % – du kannst normal weiterarbeiten`;
      $('ub-fill').style.width = (st.percent || 0) + '%';
      prog.classList.remove('hidden');
      btn.classList.add('hidden');
      if (!updateDismissed) bar.classList.remove('hidden');
    } else if (st.state === 'ready') {
      $('ub-title').textContent = `Update ${st.version || ''} ist bereit`;
      $('ub-sub').textContent = 'Ein Neustart installiert es in Sekunden';
      prog.classList.add('hidden');
      btn.classList.remove('hidden');
      bar.classList.remove('hidden');
    } else {
      bar.classList.add('hidden');
    }
  }
  if (API.onUpdate) {
    API.onUpdate((st) => {
      renderUpdate(st);
      if (manualCheck && st.state === 'latest') { toast('Du hast die neueste Version'); manualCheck = false; }
      if (manualCheck && st.state === 'error') { toast('Update-Prüfung gerade nicht möglich'); manualCheck = false; }
      if (manualCheck && st.state === 'dev') { toast('Updates gibt es nur in der installierten Version'); manualCheck = false; }
    });
    API.updateStatus().then(renderUpdate).catch(() => {});
  }
  let manualCheck = false;
  verBtn.addEventListener('click', () => {
    manualCheck = true;
    toast('Suche nach Updates …');
    API.updateCheck().catch(() => {});
  });
  $('ub-btn').addEventListener('click', () => {
    $('ub-title').textContent = 'Wird installiert …';
    $('ub-sub').textContent = 'Vantage startet gleich neu';
    API.updateInstall();
  });
  $('ub-close').addEventListener('click', () => {
    updateDismissed = true;
    $('update-bar').classList.add('hidden');
  });

  // ---------- Start ----------
  buildSegs();
  renderBell();
  renderWatchlist();
  renderHeader();
  renderPlaceholders();
  setView('entry');
  loadActive(false);
  refreshQuotes();
  Promise.race([loadCalendar(), sleep(5000)]).then(() => runScan());
  setInterval(loadCalendar, 30 * 60000);

  setInterval(() => loadActive(true), 30000);
  setInterval(refreshQuotes, 60000);
  setInterval(runScan, 5 * 60000);
})();
