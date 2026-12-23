// Vantage – Hauptprozess (Fenster + Kursdaten ohne Konto/API-Key)
const { app, BrowserWindow, ipcMain, net, shell } = require('electron');
let autoUpdater = null;
try {
  ({ autoUpdater } = require('electron-updater'));
} catch (_) { /* Updater nicht verfügbar (z. B. beim Entwickeln) */ }
const path = require('path');
const { MarketScanner } = require('./market.js');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const DEMO = process.env.VANTAGE_DEMO === '1';

// Zeitrahmen → Yahoo-Abfrage
const TF = {
  '15m': { interval: '15m', range: '60d', binance: '15m' },
  '1h': { interval: '60m', range: '1y', binance: '1h' },
  '4h': { interval: '60m', range: '730d', agg: 14400, binance: '4h' },
  '1d': { interval: '1d', range: '5y', binance: '1d' },
  '1wk': { interval: '1wk', range: '10y', binance: '1w' },
};

const cache = new Map();
async function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  const value = await fn();
  cache.set(key, { at: Date.now(), value });
  return value;
}

async function getJson(url, ua) {
  const res = await net.fetch(url, { headers: { 'User-Agent': ua || UA, Accept: 'application/json' } });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.json();
}

async function getText(url, ua) {
  const res = await net.fetch(url, { headers: { 'User-Agent': ua || UA } });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.text();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function aggregate(c, sec) {
  const out = [];
  for (const x of c) {
    const k = Math.floor(x.t / sec) * sec;
    const last = out[out.length - 1];
    if (last && last.t === k) {
      if (x.h > last.h) last.h = x.h;
      if (x.l < last.l) last.l = x.l;
      last.c = x.c;
      last.v += x.v;
    } else out.push({ ...x, t: k });
  }
  return out;
}

async function yahooChart(symbol, interval, range) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}` +
    `?interval=${interval}&range=${range}&includePrePost=false`;
  const j = await getJson(url);
  const r = j && j.chart && j.chart.result && j.chart.result[0];
  if (!r) {
    const msg = j && j.chart && j.chart.error && j.chart.error.description;
    throw new Error(msg || 'Keine Daten für ' + symbol);
  }
  const ts = r.timestamp || [];
  const q = (r.indicators && r.indicators.quote && r.indicators.quote[0]) || {};
  const candles = [];
  for (let i = 0; i < ts.length; i++) {
    const o = q.open && q.open[i];
    const h = q.high && q.high[i];
    const l = q.low && q.low[i];
    const c = q.close && q.close[i];
    if (![o, h, l, c].every((v) => typeof v === 'number' && Number.isFinite(v))) continue;
    candles.push({ t: ts[i], o, h, l, c, v: (q.volume && q.volume[i]) || 0 });
  }
  const m = r.meta || {};
  return {
    candles,
    meta: {
      symbol: m.symbol || symbol,
      name: m.shortName || m.longName || symbol,
      currency: m.currency || '',
      exchange: m.fullExchangeName || m.exchangeName || '',
      price: m.regularMarketPrice,
      priceTime: m.regularMarketTime,
      source: 'Yahoo Finance',
    },
  };
}

function binanceSymbol(symbol) {
  const m = /^([A-Z0-9]{1,15})-USD$/.exec(symbol);
  return m ? m[1] + 'USDT' : null;
}

// Öffentliche Kursdaten von Binance (ohne Konto), mit Ausweich-Adresse
async function binanceGet(pathAndQuery) {
  try {
    return await getJson('https://data-api.binance.vision' + pathAndQuery);
  } catch (err) {
    if (/HTTP (400|429|418)/.test(String(err && err.message))) throw err;
    return getJson('https://api.binance.com' + pathAndQuery);
  }
}

async function binanceChart(symbol, tfKey) {
  const bs = binanceSymbol(symbol);
  if (!bs) throw new Error('Kein Krypto-Symbol');
  const rows = await binanceGet(`/api/v3/klines?symbol=${bs}&interval=${TF[tfKey].binance}&limit=1000`);
  const candles = rows.map((k) => ({ t: Math.floor(k[0] / 1000), o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] }));
  const last = candles[candles.length - 1];
  return {
    candles,
    meta: { symbol, name: symbol.replace('-USD', ''), currency: 'USDT', exchange: 'Binance', price: last && last.c, source: 'Binance' },
  };
}

// ---------- Demo-Daten (nur mit VANTAGE_DEMO=1, für Offline-Tests) ----------
function demoChart(symbol, tfKey) {
  const dur = { '15m': 900, '1h': 3600, '4h': 14400, '1d': 86400, '1wk': 604800 }[tfKey];
  let s = [...symbol].reduce((a, ch) => a + ch.charCodeAt(0), 0) * 997 + dur;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const n = 900;
  const now = Math.floor(Date.now() / 1000 / dur) * dur;
  let p = 50 + rnd() * 200;
  const candles = [];
  for (let i = 0; i < n; i++) {
    const o = p;
    const c = o * (1 + (Math.sin(i / 70) * 0.12 + (rnd() - 0.5) * 1.4) / 100);
    candles.push({ t: now - (n - 1 - i) * dur, o, h: Math.max(o, c) * (1 + rnd() * 0.005), l: Math.min(o, c) * (1 - rnd() * 0.005), c, v: 1000 + rnd() * 4000 });
    p = c;
  }
  return { candles, meta: { symbol, name: symbol, currency: 'USD', exchange: 'Demo', price: p, source: 'Demo' } };
}

async function candlesFor(symbol, tfKey) {
  const tf = TF[tfKey];
  if (!tf) throw new Error('Unbekannter Zeitrahmen');
  if (DEMO) return demoChart(symbol, tfKey);
  if (binanceSymbol(symbol)) {
    // Yahoo führt unter demselben Kürzel teils andere Coins, deshalb zuerst Binance
    try {
      const b = await binanceChart(symbol, tfKey);
      if (b.candles.length) return b;
    } catch (_) { /* weiter mit Yahoo */ }
  }
  const d = await yahooChart(symbol, tf.interval, tf.range);
  if (!d.candles.length) throw new Error('Leere Daten');
  if (tf.agg) d.candles = aggregate(d.candles, tf.agg);
  return d;
}

ipcMain.handle('candles', async (_e, { symbol, tf }) => {
  try {
    const ttl = tf === '1d' || tf === '1wk' ? 120000 : 20000;
    return { ok: true, data: await cached(`c|${symbol}|${tf}`, ttl, () => candlesFor(symbol, tf)) };
  } catch (err) {
    return { ok: false, error: String(err && err.message ? err.message : err) };
  }
});

ipcMain.handle('quote', async (_e, { symbol }) => {
  try {
    const data = await cached(`q|${symbol}`, 25000, async () => {
      if (DEMO) {
        const d = demoChart(symbol, '1d');
        const cs = d.candles;
        return { symbol, name: d.meta.name, price: cs[cs.length - 1].c, prevClose: cs[cs.length - 2].c, currency: 'USD' };
      }
      let d = null;
      if (binanceSymbol(symbol)) d = await binanceChart(symbol, '1d').catch(() => null);
      if (!d || !d.candles.length) d = await yahooChart(symbol, '1d', '5d');
      const cs = d.candles;
      const price = typeof d.meta.price === 'number' ? d.meta.price : cs[cs.length - 1].c;
      const prevClose = cs.length >= 2 ? cs[cs.length - 2].c : null;
      return { symbol, name: d.meta.name, price, prevClose, currency: d.meta.currency };
    });
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: String(err && err.message ? err.message : err) };
  }
});

ipcMain.handle('search', async (_e, { q }) => {
  try {
    if (DEMO) return { ok: true, data: [{ symbol: q.toUpperCase(), name: q, type: 'Demo', exchange: 'Demo' }] };
    const url = `https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(q)}&quotesCount=10&newsCount=0&listsCount=0`;
    const j = await getJson(url);
    const data = (j.quotes || [])
      .filter((x) => x.symbol)
      .map((x) => ({
        symbol: x.symbol,
        name: x.shortname || x.longname || x.symbol,
        type: x.quoteTypeDisp || x.quoteType || '',
        exchange: x.exchDisp || x.exchange || '',
      }));
    return { ok: true, data };
  } catch (err) {
    return { ok: false, error: String(err && err.message ? err.message : err) };
  }
});


// =====================================================================
// "Großes Geld" – öffentlich gemeldete Positionen der großen Marktteilnehmer
// =====================================================================

// SEC verlangt einen erkennbaren Absender im User-Agent
const SEC_UA = 'Vantage Signal Terminal foragario4-collab@users.noreply.github.com';

// CFTC-Kontraktcodes für den COT-Bericht. true = Kurs ist umgekehrt notiert (USD/JPY usw.)
const COT_MAP = {
  'GC=F': ['088691'], 'XAUUSD=X': ['088691'], 'SI=F': ['084691'], 'XAGUSD=X': ['084691'],
  'CL=F': ['067651'], 'BZ=F': ['067651'], 'NG=F': ['023651'], 'HG=F': ['085692'],
  'EURUSD=X': ['099741'], '6E=F': ['099741'], 'GBPUSD=X': ['096742'], '6B=F': ['096742'],
  'AUDUSD=X': ['232741'], '6A=F': ['232741'],
  'JPY=X': ['097741', true], 'USDJPY=X': ['097741', true], '6J=F': ['097741'],
  'CHF=X': ['092741', true], 'USDCHF=X': ['092741', true], 'CAD=X': ['090741', true], 'USDCAD=X': ['090741', true],
  '^GSPC': ['13874A'], 'ES=F': ['13874A'], 'SPY': ['13874A'],
  '^NDX': ['209742'], '^IXIC': ['209742'], 'NQ=F': ['209742'], 'QQQ': ['209742'],
  '^DJI': ['124603'], 'YM=F': ['124603'],
  'BTC-USD': ['133741'], 'ETH-USD': ['146021'],
};

async function cotFor(symbol) {
  const m = COT_MAP[symbol];
  if (!m) return null;
  const url = 'https://publicreporting.cftc.gov/resource/6dca-aqww.json' +
    `?cftc_contract_market_code=${m[0]}&$order=report_date_as_yyyy_mm_dd%20DESC&$limit=53`;
  const rows = await getJson(url);
  if (!Array.isArray(rows) || rows.length < 2) throw new Error('Keine COT-Daten');
  const num = (v) => Number(v) || 0;
  const pts = rows.map((r) => ({
    date: String(r.report_date_as_yyyy_mm_dd || '').slice(0, 10),
    spec: num(r.noncomm_positions_long_all) - num(r.noncomm_positions_short_all),
    comm: num(r.comm_positions_long_all) - num(r.comm_positions_short_all),
    oi: num(r.open_interest_all),
  }));
  const index = (arr) => {
    const mn = Math.min(...arr);
    const mx = Math.max(...arr);
    return mx > mn ? ((arr[0] - mn) / (mx - mn)) * 100 : 50;
  };
  return {
    name: rows[0].contract_market_name || rows[0].market_and_exchange_names || '',
    date: pts[0].date,
    specNet: pts[0].spec,
    specChange: pts[0].spec - pts[1].spec,
    commNet: pts[0].comm,
    commChange: pts[0].comm - pts[1].comm,
    oi: pts[0].oi,
    commIndex: pts.length >= 26 ? index(pts.map((p) => p.comm)) : null,
    specIndex: pts.length >= 26 ? index(pts.map((p) => p.spec)) : null,
    inverse: !!m[1],
    weeks: pts.length,
  };
}

async function cryptoFlow(symbol) {
  const bs = binanceSymbol(symbol);
  if (!bs) return null;
  const base = 'https://fapi.binance.com';
  const res = await Promise.allSettled([
    getJson(`${base}/fapi/v1/premiumIndex?symbol=${bs}`),
    getJson(`${base}/futures/data/globalLongShortAccountRatio?symbol=${bs}&period=1h&limit=1`),
    getJson(`${base}/futures/data/topLongShortPositionRatio?symbol=${bs}&period=1h&limit=1`),
    getJson(`${base}/futures/data/openInterestHist?symbol=${bs}&period=1h&limit=25`),
    getJson(`${base}/fapi/v1/ticker/24hr?symbol=${bs}`),
  ]);
  const val = (i) => (res[i].status === 'fulfilled' ? res[i].value : null);
  if (!val(0) && !val(1) && !val(2)) throw new Error('Keine Futures-Daten für ' + bs);
  const last = (a) => (Array.isArray(a) && a.length ? a[a.length - 1] : null);
  const prem = val(0);
  const g = last(val(1));
  const t = last(val(2));
  const oi = val(3);
  const tick = val(4);
  let oiChange = null;
  if (Array.isArray(oi) && oi.length >= 2) {
    const sorted = oi.slice().sort((a, b) => a.timestamp - b.timestamp);
    const a = Number(sorted[0].sumOpenInterest);
    const b = Number(sorted[sorted.length - 1].sumOpenInterest);
    if (a > 0) oiChange = ((b - a) / a) * 100;
  }
  const n = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  return {
    pair: bs,
    funding: prem ? n(prem.lastFundingRate) : null,
    globalRatio: g ? n(g.longShortRatio) : null,
    globalLong: g ? n(g.longAccount) : null,
    topRatio: t ? n(t.longShortRatio) : null,
    topLong: t ? n(t.longAccount) : null,
    oiChange,
    oiValue: last(oi) ? n(last(oi).sumOpenInterestValue) : null,
    priceChange: tick ? n(tick.priceChangePercent) : null,
  };
}

let secTickers = null;
async function loadSecTickers() {
  if (!secTickers || Date.now() - secTickers.at > 86400000) {
    const j = await getJson('https://www.sec.gov/files/company_tickers.json', SEC_UA);
    const map = {};
    const order = [];
    for (const k of Object.keys(j)) {
      const x = j[k];
      if (!x || !x.ticker) continue;
      const t = String(x.ticker).toUpperCase();
      if (!map[t]) order.push(t);
      map[t] = { cik: x.cik_str, title: x.title };
    }
    secTickers = { at: Date.now(), map, order };
  }
  return secTickers;
}
async function secCompany(ticker) {
  await loadSecTickers();
  return secTickers.map[ticker.toUpperCase()] || null;
}

function xmlVal(block, name) {
  const m = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(block);
  if (!m) return null;
  const v = /<value>\s*([^<]*?)\s*<\/value>/.exec(m[1]);
  return (v ? v[1] : m[1].replace(/<[^>]*>/g, '')).trim();
}

function parseForm4(xml) {
  const owner = xmlVal(xml, 'rptOwnerName') || 'Unbekannt';
  const title = xmlVal(xml, 'officerTitle') || '';
  const dir = xmlVal(xml, 'isDirector');
  const role = title || (dir === '1' || dir === 'true' ? 'Direktor' : 'Insider');
  const out = [];
  const re = /<nonDerivativeTransaction>([\s\S]*?)<\/nonDerivativeTransaction>/g;
  let m;
  while ((m = re.exec(xml))) {
    const b = m[1];
    const code = xmlVal(b, 'transactionCode');
    if (code !== 'P' && code !== 'S') continue; // nur echte Käufe/Verkäufe an der Börse
    const shares = Number(xmlVal(b, 'transactionShares')) || 0;
    const price = Number(xmlVal(b, 'transactionPricePerShare')) || 0;
    out.push({ owner, role, code, shares, price, value: shares * price, date: (xmlVal(b, 'transactionDate') || '').slice(0, 10) });
  }
  return out;
}

async function insiderFor(symbol) {
  if (!/^[A-Z][A-Z.\-]{0,6}$/.test(symbol) || /-USD$/.test(symbol)) return null;
  const co = await secCompany(symbol.replace('.', '-'));
  if (!co) return null;
  const cik10 = String(co.cik).padStart(10, '0');
  const sub = await getJson(`https://data.sec.gov/submissions/CIK${cik10}.json`, SEC_UA);
  const r = sub && sub.filings && sub.filings.recent;
  if (!r || !Array.isArray(r.form)) return null;
  const since = Date.now() - 90 * 86400000;
  const list = [];
  for (let i = 0; i < r.form.length && list.length < 25; i++) {
    if (r.form[i] !== '4') continue;
    if (Date.parse(r.filingDate[i]) < since) break;
    list.push({
      acc: String(r.accessionNumber[i]).replace(/-/g, ''),
      doc: String(r.primaryDocument[i]).replace(/^xsl[^/]*\//, ''),
    });
  }
  const txs = [];
  for (const f of list) {
    try {
      const xml = await getText(`https://www.sec.gov/Archives/edgar/data/${co.cik}/${f.acc}/${f.doc}`, SEC_UA);
      txs.push(...parseForm4(xml));
    } catch (_) { /* einzelne Meldung überspringen */ }
    await sleep(130);
  }
  const buys = txs.filter((t) => t.code === 'P');
  const sells = txs.filter((t) => t.code === 'S');
  const sum = (a) => a.reduce((x, t) => x + t.value, 0);
  txs.sort((a, b) => (a.date < b.date ? 1 : -1));
  return {
    company: co.title,
    filings: list.length,
    buyers: new Set(buys.map((t) => t.owner)).size,
    sellers: new Set(sells.map((t) => t.owner)).size,
    buyValue: sum(buys),
    sellValue: sum(sells),
    recent: txs.slice(0, 5),
  };
}

async function newsFor(symbol) {
  const url = `https://query2.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(symbol)}&quotesCount=0&newsCount=12&listsCount=0`;
  const j = await getJson(url);
  return (j.news || [])
    .filter((x) => x && x.title)
    .map((x) => ({
      title: String(x.title),
      publisher: x.publisher || '',
      link: /^https:\/\//.test(x.link || '') ? x.link : null,
      time: x.providerPublishTime || null,
    }));
}

function demoFlow(symbol) {
  const crypto = binanceSymbol(symbol)
    ? { pair: binanceSymbol(symbol), funding: 0.00062, globalRatio: 2.7, globalLong: 0.73, topRatio: 1.62, topLong: 0.62, oiChange: 4.8, oiValue: 8.2e9, priceChange: -1.9 }
    : null;
  const cot = COT_MAP[symbol]
    ? { name: 'GOLD', date: '2026-12-16', specNet: 168557, specChange: 844, commNet: -190375, commChange: -982, oi: 365321, commIndex: 84, specIndex: 22, inverse: !!COT_MAP[symbol][1], weeks: 53 }
    : null;
  const insider = /^[A-Z]{1,5}$/.test(symbol)
    ? { company: symbol + ' Inc.', filings: 14, buyers: 2, sellers: 5, buyValue: 1250000, sellValue: 48200000, recent: [
      { owner: 'Doe Jane', role: 'CFO', code: 'P', shares: 5000, price: 182.4, value: 912000, date: '2026-12-10' },
      { owner: 'Smith John', role: 'Direktor', code: 'S', shares: 20000, price: 190.1, value: 3802000, date: '2026-12-03' },
    ] }
    : null;
  const news = [
    { title: `${symbol} rallies as investors cheer strong growth`, publisher: 'Reuters', link: null, time: Date.now() / 1000 - 3600 },
    { title: `Analysts upgrade ${symbol} after record quarter`, publisher: 'Bloomberg', link: null, time: Date.now() / 1000 - 7200 },
    { title: `${symbol} slides on recession fears`, publisher: 'CNBC', link: null, time: Date.now() / 1000 - 9000 },
  ];
  return { symbol, crypto, cot, insider, news, errors: {} };
}

ipcMain.handle('flow', async (_e, { symbol }) => {
  if (DEMO) return { ok: true, data: demoFlow(symbol) };
  const out = { symbol, crypto: null, cot: null, insider: null, news: null, errors: {} };
  const tasks = [
    ['crypto', 5 * 60000, cryptoFlow],
    ['cot', 3 * 3600000, cotFor],
    ['insider', 6 * 3600000, insiderFor],
    ['news', 15 * 60000, newsFor],
  ];
  await Promise.all(tasks.map(async ([k, ttl, fn]) => {
    try {
      out[k] = await cached(`f|${k}|${symbol}`, ttl, () => fn(symbol));
    } catch (err) {
      out.errors[k] = String(err && err.message ? err.message : err);
    }
  }));
  return { ok: true, data: out };
});

// ---------- Wirtschaftskalender (wichtige Termine) ----------
async function calendarWeek() {
  const rows = await getJson('https://nfs.faireconomy.media/ff_calendar_thisweek.json');
  if (!Array.isArray(rows)) throw new Error('Kalender leer');
  return rows
    .map((r) => ({
      title: String(r.title || ''),
      country: String(r.country || ''),
      time: Date.parse(r.date),
      impact: String(r.impact || ''),
      forecast: r.forecast || '',
      previous: r.previous || '',
    }))
    .filter((r) => Number.isFinite(r.time) && r.title);
}

function demoCalendar() {
  const now = Date.now();
  return [
    { title: 'CPI m/m', country: 'USD', time: now + 150 * 60000, impact: 'High', forecast: '0.3%', previous: '0.2%' },
    { title: 'Main Refinancing Rate', country: 'EUR', time: now + 5 * 3600000, impact: 'High', forecast: '2.00%', previous: '2.00%' },
    { title: 'Non-Farm Employment Change', country: 'USD', time: now + 26 * 3600000, impact: 'High', forecast: '150K', previous: '143K' },
  ];
}

ipcMain.handle('calendar', async () => {
  try {
    if (DEMO) return { ok: true, data: demoCalendar() };
    return { ok: true, data: await cached('calendar', 3600000, calendarWeek) };
  } catch (err) {
    return { ok: false, error: String(err && err.message ? err.message : err) };
  }
});

// ---------- Automatische Updates über GitHub Releases ----------
let mainWin = null;
let updateState = { state: 'idle', version: null, percent: 0, current: app.getVersion() };

function sendUpdate(patch) {
  updateState = { ...updateState, ...patch };
  if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('update-status', updateState);
}

function setupUpdater() {
  if (!autoUpdater || !app.isPackaged) return;
  autoUpdater.autoDownload = true;
  autoUpdater.autoInstallOnAppQuit = true;
  autoUpdater.on('checking-for-update', () => sendUpdate({ state: 'checking' }));
  autoUpdater.on('update-available', (info) => sendUpdate({ state: 'downloading', version: info.version, percent: 0 }));
  autoUpdater.on('update-not-available', () => sendUpdate({ state: 'latest' }));
  autoUpdater.on('download-progress', (p) => sendUpdate({ state: 'downloading', percent: Math.round(p.percent || 0) }));
  autoUpdater.on('update-downloaded', (info) => sendUpdate({ state: 'ready', version: info.version, percent: 100 }));
  autoUpdater.on('error', (err) => sendUpdate({ state: 'error', error: String(err && err.message ? err.message : err).slice(0, 200) }));
  const check = () => autoUpdater.checkForUpdates().catch(() => { /* Fehler kommt über das error-Event */ });
  setTimeout(check, 8000);
  setInterval(check, 3 * 3600000);
}

ipcMain.handle('update-status', () => updateState);
ipcMain.handle('update-check', async () => {
  if (!autoUpdater || !app.isPackaged) {
    sendUpdate({ state: 'dev' });
    return updateState;
  }
  try {
    await autoUpdater.checkForUpdates();
  } catch (err) {
    sendUpdate({ state: 'error', error: String(err && err.message ? err.message : err).slice(0, 200) });
  }
  return updateState;
});
ipcMain.handle('update-install', () => {
  if (autoUpdater && updateState.state === 'ready') {
    setImmediate(() => autoUpdater.quitAndInstall(true, true));
    return true;
  }
  return false;
});

// ---------- Markt-Scanner (Startseite) ----------
let market = null;
function startMarket() {
  const demoSyms = Array.from({ length: 2600 }, (_, i) => {
    const a = (n) => String.fromCharCode(65 + (n % 26));
    return a(i / 676) + a(i / 26) + a(i) + 'X';
  });
  market = new MarketScanner({
    fast: DEMO,
    sleep: (ms) => sleep(Math.max(ms, DEMO ? 1 : 0)),
    file: path.join(app.getPath('userData'), DEMO ? 'markt-demo.json' : 'markt.json'),
    secList: async () => (DEMO ? demoSyms : (await loadSecTickers()).order),
    yahoo: async (symbol) => {
      const d = DEMO ? demoChart(symbol, '1d') : await yahooChart(symbol, '1d', '2y');
      if (DEMO) d.candles.forEach((c) => { c.v *= 50000; });
      return d;
    },
    binance: async (q) => {
      if (!DEMO) return binanceGet(q);
      if (q.includes('ticker')) {
        return ['BTC', 'ETH', 'SOL', 'XRP', 'BNB', 'DOGE', 'ADA', 'LINK', 'AVAX', 'SUI'].map((b, i) => ({ symbol: b + 'USDT', quoteVolume: 1e9 - i, closeTime: Date.now() }));
      }
      const s = /symbol=([A-Z0-9]+)USDT/.exec(q)[1];
      return demoChart(s + '-USD', '1d').candles.map((c) => [c.t * 1000, c.o, c.h, c.l, c.c, c.v]);
    },
    send: (patch) => { if (mainWin && !mainWin.isDestroyed()) mainWin.webContents.send('market', patch); },
  });
  market.start().catch(() => {});
}
// ---------- Live-Kurse: Coins gebündelt, übrige Werte einzeln ----------
ipcMain.handle('live-crypto', async (_e, { symbols }) => {
  try {
    const known = new Set((market ? market.universe : []).filter((u) => u.cls === 'crypto').map((u) => u.symbol));
    const list = symbols.filter((x) => known.has(x)).slice(0, 80);
    if (!list.length) return { ok: true, data: {} };
    const out = {};
    if (DEMO) {
      for (const x of list) out[x] = demoChart(x, '1d').meta.price * (1 + (Math.random() - 0.5) / 500);
      return { ok: true, data: out };
    }
    const q = encodeURIComponent(JSON.stringify(list.map(binanceSymbol)));
    for (const r of await binanceGet(`/api/v3/ticker/price?symbols=${q}`)) {
      const v = Number(r.price);
      if (v > 0) out[r.symbol.slice(0, -4) + '-USD'] = v;
    }
    return { ok: true, data: out };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
});
ipcMain.handle('live-one', async (_e, { symbol }) => {
  try {
    if (market && market.block.yahoo > Date.now()) return { ok: false, paused: true };
    const d = DEMO ? demoChart(symbol, '1d') : await yahooChart(symbol, '1d', '1d');
    if (!(d.meta.price > 0)) return { ok: false };
    const price = DEMO ? d.meta.price * (1 + (Math.random() - 0.5) / 500) : d.meta.price;
    return { ok: true, price, time: DEMO ? Date.now() : (d.meta.priceTime || 0) * 1000 };
  } catch (err) {
    const msg = String((err && err.message) || err);
    if (/HTTP (429|999)/.test(msg) && market) market.block.yahoo = Math.max(market.block.yahoo, Date.now() + 60000);
    return { ok: false, error: msg };
  }
});
ipcMain.handle('market-get', () => (market ? market.snapshot() : { items: [], status: { total: 0, done: 0, busy: true } }));
ipcMain.handle('market-refresh', () => (market && market.hot ? market.refresh() : 0));
app.on('before-quit', () => { if (market) market.save(); });

function createWindow() {
  const win = new BrowserWindow({
    width: 1480,
    height: 920,
    minWidth: 1120,
    minHeight: 720,
    backgroundColor: '#08090c',
    title: 'Vantage',
    icon: path.join(__dirname, 'build', 'icon.png'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#08090c', symbolColor: '#e5e5ea', height: 48 },
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWin = win;
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.loadFile(path.join(__dirname, 'src', 'index.html'));
}

app.setAppUserModelId('at.vantage.terminal');
app.whenReady().then(() => {
  startMarket();
  createWindow();
  setupUpdater();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
