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
    if (/^\^(GDAXI|MDAXI|STOXX50E|FCHI|ATX|AEX|IBEX)$/.test(sym) || /\.(DE|PA|AS|MI|VI|MC)$/.test(sym)) return ['EUR'];
    if (sym === '^FTSE' || /\.L$/.test(sym)) return ['GBP'];
    if (/\.SW$/.test(sym) || sym === '^SSMI') return ['CHF'];
    if (/\.(CO|ST)$/.test(sym)) return [];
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
    $('h-name').textContent = (w && w.name) || (mk.items.get(state.active) || {}).name || (cur && cur.meta.name) || state.active || '—';
    $('wl-add').classList.toggle('hidden', !!w);
    const parts = [state.active];
    if (cur) {
      if (cur.meta.exchange) parts.push(cur.meta.exchange);
      if (cur.meta.currency) parts.push(cur.meta.currency);
      parts.push('Quelle: ' + cur.meta.source);
      const tt = live.trade.get(state.active);
      if (tt) parts.push(`Letzter Handel ${fmtWhen(tt)}`);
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
        `<div class="wl-price" data-lp="${esc(w.symbol)}">${q ? fmtPrice(q.price) : '—'}</div>` +
        `<div class="wl-sym">${esc(w.symbol)}${s && s.signal ? pill(s.signal, s.signal === 'NEUTRAL' ? '–' : s.signal) : ''}</div>` +
        `<div data-lc="${esc(w.symbol)}" class="wl-chg ${chg == null ? '' : chg >= 0 ? 'up' : 'down'}">${chg == null ? '' : fmtPct(chg)}</div>` +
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
  }

  const STATUS_TXT = { go: 'Jetzt einsteigen', wait: 'Auf Rücksetzer warten', stop: 'Finger weg', old: 'Kurs nicht aktuell', gone: 'Nicht mehr gültig' };
  const starsHtml = (n) => `<span class="stars" title="${n} von 5">${'★'.repeat(n)}<i>${'★'.repeat(5 - n)}</i></span>`;
  const CLASSES = [['all', 'Alle'], ['stock', 'Aktien'], ['crypto', 'Krypto'], ['etf', 'ETFs'], ['fx', 'Forex'], ['comm', 'Rohstoffe'], ['index', 'Indizes']];
  const CLS_LABEL = { stock: 'Aktie', crypto: 'Krypto', etf: 'ETF', fx: 'Forex', comm: 'Rohstoff', index: 'Index' };
  const PAGE = 60;
  const mk = {
    items: new Map(), status: null, cls: 'all', dir: 'all', go: false, find: '',
    shown: PAGE, list: [], dirty: false, lastDraw: 0, timer: null, hover: false,
  };

  function ageText(t) {
    const m = Math.max(0, Math.round((Date.now() - t) / 60000));
    if (m < 1) return 'gerade geprüft';
    return m < 60 ? `geprüft vor ${m} Min.` : `geprüft vor ${Math.round(m / 60)} Std.`;
  }

  const statusText = (r) => (r.st === 'wait' && r.dir < 0 ? 'Auf Anstieg warten' : STATUS_TXT[r.st]);

  /** Ampel: Wirtschaftstermine und Alter des Kurses gehen vor */
  function marketStatus(r, now) {
    if (highEvents(r.symbol, now - 15 * 60000, now + 90 * 60000).length) return 'stop';
    if (r.dir > 0 ? r.price <= r.plan.sl : r.price >= r.plan.sl) return 'gone';
    if (now - Math.max(r.t, r.liveAt || 0) > 270 * 60000) return 'old';
    return r.inZone ? 'go' : 'wait';
  }
  const STATUS_RANK = { go: 30, wait: 0, old: -500, gone: -800, stop: -1000 };

  function marketList() {
    const now = Date.now();
    const q = mk.find.trim().toLowerCase();
    const base = [];
    const counts = { all: 0 };
    for (const r of mk.items.values()) {
      r.st = marketStatus(r, now);
      if (mk.dir !== 'all' && r.signal !== mk.dir) continue;
      if (mk.go && r.st !== 'go') continue;
      if (q && !r.symbol.toLowerCase().includes(q) && !r.name.toLowerCase().includes(q)) continue;
      counts.all++;
      counts[r.cls] = (counts[r.cls] || 0) + 1;
      if (mk.cls !== 'all' && r.cls !== mk.cls) continue;
      r.rk = r.stars * 100 + STATUS_RANK[r.st] + Math.abs(r.score);
      base.push(r);
    }
    base.sort((a, b) => b.rk - a.rk);
    return { list: base, counts };
  }

  function sparkSvg(v, dir) {
    const lo = Math.min(...v);
    const span = Math.max(...v) - lo || 1;
    const pts = v.map((y, i) => `${((i / (v.length - 1)) * 104).toFixed(1)},${(32 - ((y - lo) / span) * 30).toFixed(1)}`).join(' ');
    return `<svg class="mc-spark" viewBox="0 0 104 34"><polyline points="${pts}" fill="none" stroke="${dir > 0 ? '#30d158' : '#ff453a'}" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
  }

  function marketCard(r) {
    const p = r.plan;
    const ref = r.price;
    const rel = (v) => fmtPct(((v - p.entry) / p.entry) * 100);
    return `<div class="mcard ${r.st}" data-sym="${esc(r.symbol)}">
      <div class="mc-top"><div class="mc-name"><b title="${esc(r.name)}">${esc(r.name)}</b><span>${esc(r.symbol)} · ${CLS_LABEL[r.cls]}</span></div>${pill(r.signal)}</div>
      <div class="mc-mid"><div class="mc-price"><b data-lp="${esc(r.symbol)}">${fmtPrice(ref)}</b><span class="${r.chg >= 0 ? 'up' : 'down'}">${fmtPct(r.chg)}</span></div>${sparkSvg(r.spark, r.dir)}</div>
      <div class="mc-row">${starsHtml(r.stars)}<span class="ampel ${r.st}" data-ls="${esc(r.symbol)}"><i></i>${statusText(r)}</span></div>
      <div class="mc-zone"><span>${r.dir > 0 ? 'Kaufen zwischen' : 'Short zwischen'}</span><b>${fmtPrice(p.zoneLo, ref)} – ${fmtPrice(p.zoneHi, ref)}</b></div>
      <div class="mc-lv">
        <div><span>Stop <small>${rel(p.sl)}</small></span><b class="down">${fmtPrice(p.sl, ref)}</b></div>
        <div><span>Ziel <small>${rel(p.tp1)}</small></span><b class="up">${fmtPrice(p.tp1, ref)}</b></div>
      </div>
      <div class="mc-why">${esc(r.reasons.slice(0, 2).join(' · '))}</div>
      <div class="mc-foot"><span>${ageText(r.t)}</span><span>${r.count ? `früher ${Math.round(r.winRate * r.count)} von ${r.count} im Plus` : 'keine früheren Signale'}</span></div>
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

  function renderMarketStatus(counts) {
    const st = mk.status;
    const n = (v) => nf(0).format(v);
    $('chips').innerHTML = CLASSES.map(([k, l]) => `<button class="chip${mk.cls === k ? ' on' : ''}" data-cls="${k}">${l}<em>${n(counts[k] || 0)}</em></button>`).join('');
    let txt = 'Markt wird geprüft …';
    if (st && st.total) {
      txt = st.busy
        ? `${n(st.done)} von ${n(st.total)} Werten geprüft · ${n(mk.items.size)} Einstiege gefunden`
        : `${n(st.total)} Werte geprüft · ${n(mk.items.size)} Einstiege · beste zuerst`;
      if (st.yahooPause) txt += ` · Aktienquelle pausiert bis ${clock(st.yahooPause).slice(0, 5)}`;
      else if (st.yahooOk === false) txt += ' · Aktienquelle gerade nicht erreichbar';
      if (st.binanceOk === false) txt += ' · Kryptoquelle gerade nicht erreichbar';
      $('mprog-fill').style.width = `${(st.done / st.total) * 100}%`;
    }
    $('entry-sub').textContent = txt;
    $('mprog').classList.toggle('done', !!(st && !st.busy));
  }

  /** keep = Liste nicht umsortieren, solange gelesen wird */
  function renderEntry(keep) {
    if (state.view !== 'entry') return;
    renderEvents();
    const { list, counts } = marketList();
    renderMarketStatus(counts);
    if (keep === true) return;
    mk.list = list;
    mk.dirty = false;
    mk.lastDraw = Date.now();
    $('mnew').classList.add('hidden');
    $('mgrid').innerHTML = list.slice(0, mk.shown).map(marketCard).join('');
    const busy = !mk.status || mk.status.busy;
    const filtered = mk.cls !== 'all' || mk.dir !== 'all' || mk.go || mk.find.trim();
    $('mempty').innerHTML = list.length ? '' : busy && !filtered
      ? '<div class="card empty"><div class="spinner"></div><h3>Der Markt wird geprüft …</h3><p>Die ersten Einstiege erscheinen gleich, danach füllt sich die Seite laufend.</p></div>'
      : `<div class="card empty"><h3>Keine passenden Einstiege</h3><p>${filtered ? 'Mit diesen Filtern gibt es gerade nichts. Wähle weniger Filter aus.' : 'Kein Wert hat gerade ein klares Signal. Abwarten schützt dein Konto.'}</p></div>`;
  }

  function moreCards() {
    if (mk.shown >= mk.list.length) return;
    const from = mk.shown;
    mk.shown += PAGE;
    $('mgrid').insertAdjacentHTML('beforeend', mk.list.slice(from, mk.shown).map(marketCard).join(''));
  }

  function redrawFromTop() {
    mk.shown = PAGE;
    $('entry-scroll').scrollTop = 0;
    renderEntry();
  }

  function onMarket(patch) {
    for (const r of patch.items || []) {
      if (r.signal === 'NEUTRAL') mk.items.delete(r.symbol);
      else mk.items.set(r.symbol, r);
    }
    mk.status = patch.status || mk.status;
    if ((patch.items || []).length) mk.dirty = true;
    if (state.view !== 'entry') return;
    const reading = $('entry-scroll').scrollTop > 40 || mk.hover;
    const due = Date.now() - mk.lastDraw > (mk.list.length < 12 ? 1200 : 5000);
    if (mk.dirty && !reading && due) renderEntry();
    else {
      renderEntry(true);
      $('mnew').classList.toggle('hidden', !(mk.dirty && reading && Date.now() - mk.lastDraw > 20000));
    }
  }

  async function loadCalendar() {
    const r = await API.calendar().catch(() => null);
    state.calendarOk = !!(r && r.ok);
    if (r && r.ok) state.calendar = r.data;
    if (state.view === 'entry') renderEntry();
  }

  // ---------- Laden ----------
  function showOverlay(text, isErr) {
    const o = $('chart-overlay');
    o.classList.remove('hidden');
    o.classList.toggle('err', !!isErr);
    o.querySelector('span').textContent = text;
  }
  function hideOverlay() { $('chart-overlay').classList.add('hidden'); }

  // ---------- Live-Kurse ----------
  const live = { okAt: 0, err: '', busyC: false, busyY: 0, turn: 0, activeAt: 0, trade: new Map() };

  function setLive(ok, msg) {
    if (ok) { live.okAt = Date.now(); live.err = ''; } else live.err = msg || 'Keine Verbindung';
    renderClock();
  }

  /** Uhr läuft jede Sekunde; daneben steht, wie alt der letzte Kurs wirklich ist */
  function renderClock() {
    const el = $('live');
    const now = Date.now();
    const age = live.okAt ? Math.round((now - live.okAt) / 1000) : null;
    const fresh = age != null && age <= 15;
    el.className = 'live ' + (fresh ? 'ok' : live.okAt || live.err ? 'err' : '');
    const txt = age == null ? (live.err ? 'Keine Verbindung' : 'Verbinde …')
      : age <= 2 ? 'Live' : age < 60 ? `Kurs vor ${age} Sek.` : `Kurs vor ${Math.round(age / 60)} Min.`;
    el.querySelector('span').textContent = `${clock(now)} · ${txt}`;
    el.title = live.err || 'Krypto jede Sekunde, andere Werte alle paar Sekunden';
  }

  function visibleCards() {
    const box = $('entry-scroll').getBoundingClientRect();
    const out = [];
    for (const c of $('mgrid').children) {
      const r = c.getBoundingClientRect();
      if (r.top > box.bottom) break;
      if (r.bottom > box.top) out.push(c.dataset.sym);
    }
    return out;
  }

  function applyLive(sym, price, tradeTime) {
    const q = state.quotes[sym];
    const m = mk.items.get(sym);
    const cur = state.current && state.current.symbol === sym ? state.current : null;
    const before = cur ? cur.candles[cur.candles.length - 1].c : m ? m.price : q ? q.price : null;
    const now = Date.now();
    if (tradeTime) live.trade.set(sym, tradeTime);
    if (q) { q.price = price; q.liveAt = now; }
    if (m) {
      if (m.price > 0) m.chg = ((1 + m.chg / 100) * (price / m.price) - 1) * 100;
      m.price = price;
      m.liveAt = now;
      m.inZone = m.dir > 0 ? price <= m.plan.zoneHi : price >= m.plan.zoneLo;
      m.st = marketStatus(m, now);
    }
    const key = CSS.escape(sym);
    document.querySelectorAll(`[data-lp="${key}"]`).forEach((el) => {
      const t = fmtPrice(price);
      if (el.textContent === t) return;
      el.textContent = t;
      if (before == null || price === before) return;
      el.classList.remove('tick-up', 'tick-down');
      void el.offsetWidth;
      el.classList.add(price > before ? 'tick-up' : 'tick-down');
    });
    if (q && q.prevClose) {
      const chg = ((price - q.prevClose) / q.prevClose) * 100;
      document.querySelectorAll(`[data-lc="${key}"]`).forEach((el) => {
        el.textContent = fmtPct(chg);
        el.className = 'wl-chg ' + (chg >= 0 ? 'up' : 'down');
      });
    }
    if (m) {
      document.querySelectorAll(`[data-ls="${key}"]`).forEach((el) => {
        el.className = 'ampel ' + m.st;
        el.innerHTML = '<i></i>' + statusText(m);
        el.closest('.mcard').className = 'mcard ' + m.st;
      });
    }
    if (cur) {
      const k = cur.candles[cur.candles.length - 1];
      if (now / 1000 < k.t + DUR[cur.tf]) {
        k.c = price;
        k.h = Math.max(k.h, price);
        k.l = Math.min(k.l, price);
        if (state.view === 'terminal') chart.draw();
      }
      renderHeader();
    }
  }

  const isCoin = (sym) => /-USD$/.test(sym);

  async function liveTick() {
    renderClock();
    if (document.hidden) return;
    const cards = state.view === 'entry' ? visibleCards() : [];
    const wl = state.wl.map((w) => w.symbol);
    const want = [...new Set([...(state.view === 'terminal' ? [state.active] : []), ...cards, ...wl])];

    const coins = want.filter(isCoin);
    if (coins.length && !live.busyC) {
      live.busyC = true;
      API.liveCrypto(coins).then((r) => {
        if (!r.ok) return;
        const got = Object.keys(r.data);
        got.forEach((x) => applyLive(x, r.data[x]));
        if (got.length) setLive(true);
      }).catch(() => {}).finally(() => { live.busyC = false; });
    }

    // Übrige Werte: höchstens eine Abfrage pro Sekunde, der offene Chart hat Vorrang
    const rest = want.filter((x) => !isCoin(x));
    if (!rest.length || live.busyY >= 2) return;
    let sym;
    if (state.view === 'terminal' && !isCoin(state.active) && Date.now() - live.activeAt > 1900) {
      sym = state.active;
      live.activeAt = Date.now();
    } else sym = rest[live.turn++ % rest.length];
    live.busyY++;
    API.liveOne(sym).then((r) => {
      if (r.ok) { applyLive(sym, r.price, r.time); setLive(true); } else if (r.error) live.err = r.error;
    }).catch(() => {}).finally(() => { live.busyY--; });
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
        if (!r.ok) return;
        const old = state.quotes[w.symbol];
        const keep = old && old.liveAt > Date.now() - 60000;
        state.quotes[w.symbol] = keep ? { ...r.data, price: old.price, liveAt: old.liveAt } : r.data;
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

  function setTf(k, sym) {
    if (k === state.tf) return;
    if (sym) { state.active = sym; store.set('active', sym); }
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
    if (v === 'entry') renderEntry();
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
    for (const id of ['tf', 'tf2']) {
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
  $('entry-refresh').addEventListener('click', async () => {
    const n = await API.marketRefresh().catch(() => 0);
    toast(n ? `Die ${n} besten Einstiege werden neu geprüft` : 'Alles ist gerade erst geprüft worden');
    redrawFromTop();
  });
  const scroller = $('entry-scroll');
  scroller.addEventListener('click', (e) => {
    const el = e.target.closest('[data-sym]');
    if (!el) return;
    if (state.tf !== '1d') setTf('1d', el.getAttribute('data-sym'));
    selectSymbol(el.getAttribute('data-sym'));
  });
  scroller.addEventListener('scroll', () => {
    if (scroller.scrollTop + scroller.clientHeight > scroller.scrollHeight - 700) moreCards();
  });
  $('mgrid').addEventListener('mouseenter', () => { mk.hover = true; });
  $('mgrid').addEventListener('mouseleave', () => { mk.hover = false; });
  $('mnew').addEventListener('click', redrawFromTop);
  $('chips').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cls]');
    if (b) { mk.cls = b.dataset.cls; redrawFromTop(); }
  });
  $('mdir').addEventListener('click', (e) => {
    const b = e.target.closest('[data-dir]');
    if (!b) return;
    mk.dir = b.dataset.dir;
    $('mdir').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    redrawFromTop();
  });
  $('only-go').addEventListener('click', () => {
    mk.go = !mk.go;
    $('only-go').classList.toggle('on', mk.go);
    redrawFromTop();
  });
  let findTimer = null;
  $('mfind').addEventListener('input', (e) => {
    clearTimeout(findTimer);
    findTimer = setTimeout(() => { mk.find = e.target.value; redrawFromTop(); }, 160);
  });
  $('wl-add').addEventListener('click', () => {
    const cur = state.current && state.current.symbol === state.active ? state.current : null;
    const m = mk.items.get(state.active);
    addSymbol({ symbol: state.active, name: (m && m.name) || (cur && cur.meta.name) || state.active });
    renderHeader();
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
  API.onMarket(onMarket);
  API.marketGet().then((m) => { onMarket(m); renderEntry(); }).catch(() => {});
  setView('entry');
  loadActive(false);
  refreshQuotes();
  Promise.race([loadCalendar(), sleep(5000)]).then(() => runScan());
  setInterval(loadCalendar, 30 * 60000);

  setInterval(liveTick, 1000);
  setInterval(() => loadActive(true), 30000);
  setInterval(refreshQuotes, 60000);
  setInterval(runScan, 5 * 60000);
})();
