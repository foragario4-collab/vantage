/* Vantage – Kerzen-Chart (Canvas, ohne externe Bibliothek) */
(function () {
  'use strict';

  const COL = {
    grid: 'rgba(255,255,255,0.045)',
    text: 'rgba(235,235,245,0.5)',
    up: '#30d158',
    down: '#ff453a',
    ema20: '#64d2ff',
    ema50: '#ffd60a',
    ema200: '#bf5af2',
    cross: 'rgba(235,235,245,0.32)',
    entry: '#0a84ff',
  };
  const FONT = '11px "Segoe UI Variable Text", "Segoe UI", -apple-system, system-ui, sans-serif';
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function niceStep(raw) {
    if (!(raw > 0)) return 1;
    const p = Math.pow(10, Math.floor(Math.log10(raw)));
    const f = raw / p;
    return (f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10) * p;
  }

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  class CandleChart {
    constructor(el, fmt) {
      this.el = el;
      this.fmt = fmt; // { price(p), time(t, tf) }
      this.canvas = document.createElement('canvas');
      el.appendChild(this.canvas);
      this.ctx = this.canvas.getContext('2d');
      this.data = null;
      this.visible = 130;
      this.offset = 0;
      this.mouse = null;
      this.drag = null;
      this.w = 0;
      this.h = 0;

      new ResizeObserver(() => this.resize()).observe(el);

      this.canvas.addEventListener('wheel', (e) => {
        e.preventDefault();
        const f = e.deltaY > 0 ? 1.12 : 1 / 1.12;
        this.visible = clamp(Math.round(this.visible * f), 30, Math.max(30, Math.min(800, this.n())));
        this.clampOffset();
        this.draw();
      }, { passive: false });

      this.canvas.addEventListener('mousedown', (e) => {
        this.drag = { x: e.clientX, offset: this.offset };
        this.canvas.style.cursor = 'grabbing';
      });
      window.addEventListener('mouseup', () => {
        this.drag = null;
        this.canvas.style.cursor = 'crosshair';
      });
      this.canvas.addEventListener('mousemove', (e) => {
        const r = this.canvas.getBoundingClientRect();
        this.mouse = { x: e.clientX - r.left, y: e.clientY - r.top };
        if (this.drag && this.layout) {
          const dx = e.clientX - this.drag.x;
          this.offset = this.drag.offset + Math.round(dx / this.layout.bw);
          this.clampOffset();
        }
        this.draw();
      });
      this.canvas.addEventListener('mouseleave', () => {
        this.mouse = null;
        this.draw();
      });
      this.canvas.addEventListener('dblclick', () => {
        this.offset = 0;
        this.visible = 130;
        this.clampOffset();
        this.draw();
      });
      this.canvas.style.cursor = 'crosshair';
    }

    n() {
      return this.data ? this.data.candles.length : 0;
    }

    clampOffset() {
      this.offset = clamp(this.offset, 0, Math.max(0, this.n() - 20));
    }

    resize() {
      const r = this.el.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      this.w = Math.max(10, Math.floor(r.width));
      this.h = Math.max(10, Math.floor(r.height));
      this.canvas.width = Math.round(this.w * dpr);
      this.canvas.height = Math.round(this.h * dpr);
      this.canvas.style.width = this.w + 'px';
      this.canvas.style.height = this.h + 'px';
      this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.draw();
    }

    setData(d, keepView) {
      this.data = d;
      if (!keepView) {
        this.offset = 0;
        this.visible = 130;
      }
      this.visible = clamp(this.visible, 30, Math.max(30, this.n()));
      this.clampOffset();
      this.draw();
    }

    draw() {
      const ctx = this.ctx;
      const W = this.w;
      const H = this.h;
      if (!W || !H) return;
      ctx.clearRect(0, 0, W, H);
      if (!this.data || !this.n()) return;

      const d = this.data;
      const c = d.candles;
      const n = c.length;
      const axisW = 84;
      const axisH = 28;
      const padT = 40;
      const plotW = W - axisW;
      const plotH = H - axisH - padT;
      const end = n - this.offset;
      const start = Math.max(0, end - this.visible);
      const rightPad = this.offset === 0 ? (d.plan ? 16 : 8) : 0;
      const bw = plotW / (this.visible + rightPad);
      const xOf = (i) => (i - start + 0.5) * bw;

      let hi = -Infinity;
      let lo = Infinity;
      for (let i = start; i < end; i++) {
        if (c[i].h > hi) hi = c[i].h;
        if (c[i].l < lo) lo = c[i].l;
      }
      const plan = this.offset === 0 ? d.plan : null;
      if (plan) {
        for (const v of [plan.sl, plan.tp1, plan.tp2]) {
          if (v > hi) hi = v;
          if (v < lo) lo = v;
        }
      }
      const pad = (hi - lo) * 0.07 || Math.abs(hi) * 0.01 || 1;
      hi += pad;
      lo -= pad;
      const yOf = (p) => padT + ((hi - p) / (hi - lo)) * plotH;
      const pOf = (y) => hi - ((y - padT) / plotH) * (hi - lo);
      this.layout = { bw };

      ctx.font = FONT;
      ctx.textBaseline = 'middle';

      // Preis-Raster
      const step = niceStep((hi - lo) / Math.max(3, Math.floor(plotH / 70)));
      ctx.strokeStyle = COL.grid;
      ctx.lineWidth = 1;
      const gridLabels = [];
      for (let p = Math.ceil(lo / step) * step; p <= hi; p += step) {
        const y = Math.round(yOf(p)) + 0.5;
        if (y < padT || y > padT + plotH) continue;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(plotW, y);
        ctx.stroke();
        gridLabels.push({ y, text: this.fmt.price(p) });
      }

      // Zeit-Raster
      ctx.textAlign = 'center';
      ctx.fillStyle = COL.text;
      const every = Math.max(1, Math.round(120 / bw));
      const avgDur = end - start > 1 ? (c[end - 1].t - c[start].t) / (end - start - 1) : 0;
      const coarse = avgDur * every >= 86400;
      for (let i = start; i < end; i++) {
        if (i % every !== 0) continue;
        const x = Math.round(xOf(i)) + 0.5;
        if (x < 30 || x > plotW - 30) continue;
        ctx.beginPath();
        ctx.moveTo(x, padT);
        ctx.lineTo(x, padT + plotH);
        ctx.stroke();
        ctx.fillText(this.fmt.time(c[i].t, d.tf, false, coarse), x, H - axisH / 2);
      }

      ctx.save();
      ctx.beginPath();
      ctx.rect(0, padT, plotW, plotH);
      ctx.clip();

      // EMAs
      ctx.lineWidth = 1.4;
      ctx.lineJoin = 'round';
      for (const [key, col] of [['ema200', COL.ema200], ['ema50', COL.ema50], ['ema20', COL.ema20]]) {
        const arr = d[key];
        if (!arr) continue;
        ctx.strokeStyle = col;
        ctx.globalAlpha = 0.85;
        ctx.beginPath();
        let pen = false;
        for (let i = Math.max(0, start - 1); i < end; i++) {
          const v = arr[i];
          if (v == null) { pen = false; continue; }
          const x = xOf(i);
          const y = yOf(v);
          if (pen) ctx.lineTo(x, y); else { ctx.moveTo(x, y); pen = true; }
        }
        ctx.stroke();
      }
      ctx.globalAlpha = 1;

      // Kerzen
      const cw = Math.max(1, Math.min(14, bw * 0.66));
      for (let i = start; i < end; i++) {
        const k = c[i];
        const up = k.c >= k.o;
        const col = up ? COL.up : COL.down;
        const x = Math.round(xOf(i));
        ctx.strokeStyle = col;
        ctx.fillStyle = col;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x + 0.5, Math.round(yOf(k.h)));
        ctx.lineTo(x + 0.5, Math.round(yOf(k.l)));
        ctx.stroke();
        const y1 = yOf(Math.max(k.o, k.c));
        const y2 = yOf(Math.min(k.o, k.c));
        const bh = Math.max(1, Math.round(y2 - y1));
        ctx.fillRect(Math.round(x + 0.5 - cw / 2), Math.round(y1), Math.max(1, Math.round(cw)), bh);
      }

      // Backtest-Signale
      if (d.trades) {
        for (const t of d.trades) {
          if (t.i < start || t.i >= end) continue;
          const k = c[t.i];
          const x = xOf(t.i);
          const s = Math.max(4, Math.min(6, bw * 0.45));
          ctx.fillStyle = t.dir > 0 ? COL.up : COL.down;
          ctx.globalAlpha = t.open ? 1 : t.win ? 0.95 : 0.45;
          ctx.beginPath();
          if (t.dir > 0) {
            const y = yOf(k.l) + 8;
            ctx.moveTo(x, y);
            ctx.lineTo(x - s, y + s * 1.5);
            ctx.lineTo(x + s, y + s * 1.5);
          } else {
            const y = yOf(k.h) - 8;
            ctx.moveTo(x, y);
            ctx.lineTo(x - s, y - s * 1.5);
            ctx.lineTo(x + s, y - s * 1.5);
          }
          ctx.closePath();
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }

      // Trade-Plan-Linien
      const tags = [];
      if (plan) {
        const x0 = xOf(n - 1);
        const lines = [
          { v: plan.tp2, col: COL.up, label: 'Ziel 2' },
          { v: plan.tp1, col: COL.up, label: 'Ziel 1' },
          { v: plan.entry, col: COL.entry, label: 'Einstiegszone' },
          { v: plan.sl, col: COL.down, label: 'Stop' },
        ];
        // Zonen
        ctx.fillStyle = 'rgba(48,209,88,0.07)';
        ctx.fillRect(x0, Math.min(yOf(plan.entry), yOf(plan.tp2)), plotW - x0, Math.abs(yOf(plan.tp2) - yOf(plan.entry)));
        ctx.fillStyle = 'rgba(255,69,58,0.08)';
        ctx.fillRect(x0, Math.min(yOf(plan.entry), yOf(plan.sl)), plotW - x0, Math.abs(yOf(plan.sl) - yOf(plan.entry)));
        if (plan.zoneLo != null) {
          ctx.fillStyle = 'rgba(10,132,255,0.16)';
          const zy1 = yOf(plan.zoneHi);
          ctx.fillRect(x0, zy1, plotW - x0, Math.max(1, yOf(plan.zoneLo) - zy1));
        }
        ctx.setLineDash([5, 4]);
        for (const l of lines) {
          const y = Math.round(yOf(l.v)) + 0.5;
          ctx.strokeStyle = l.col;
          ctx.globalAlpha = 0.9;
          ctx.beginPath();
          ctx.moveTo(x0, y);
          ctx.lineTo(plotW, y);
          ctx.stroke();
          tags.push({ y, ly: y, lx: x0, col: l.col, text: this.fmt.price(l.v), label: l.label });
        }
        ctx.setLineDash([]);
        ctx.globalAlpha = 1;
      }
      ctx.restore();

      // Letzter Kurs
      const lastK = c[n - 1];
      const ly = Math.round(yOf(lastK.c)) + 0.5;
      if (this.offset === 0 && !plan && ly > padT && ly < padT + plotH) {
        tags.push({ y: ly, col: lastK.c >= lastK.o ? COL.up : COL.down, text: this.fmt.price(lastK.c), strong: true });
      }

      // Preis-Tags rechts (Überlappung vermeiden)
      tags.sort((a, b) => a.y - b.y);
      for (let i = 1; i < tags.length; i++) if (tags[i].y - tags[i - 1].y < 20) tags[i].y = tags[i - 1].y + 20;
      ctx.textAlign = 'left';
      ctx.fillStyle = COL.text;
      for (const g of gridLabels) {
        if (tags.some((t) => Math.abs(t.y - g.y) < 16)) continue;
        ctx.fillText(g.text, plotW + 12, g.y);
      }
      for (const t of tags) {
        roundRect(ctx, plotW + 4, t.y - 9, axisW - 8, 18, 5);
        ctx.fillStyle = t.col;
        ctx.globalAlpha = t.strong ? 1 : 0.9;
        ctx.fill();
        ctx.globalAlpha = 1;
        ctx.fillStyle = t.col === COL.ema50 ? '#000' : '#fff';
        ctx.font = '600 11px "Segoe UI Variable Text", "Segoe UI", -apple-system, system-ui, sans-serif';
        ctx.fillText(t.text, plotW + 10, t.y + 0.5);
        if (t.label) {
          ctx.font = '500 10px "Segoe UI Variable Text", "Segoe UI", -apple-system, system-ui, sans-serif';
          ctx.fillStyle = t.col;
          ctx.fillText(t.label, t.lx + 6, t.ly - 8);
        }
      }
      ctx.font = FONT;

      // Fadenkreuz
      let idx = n - 1;
      const m = this.mouse;
      if (m && !this.drag && m.x < plotW && m.y > padT && m.y < padT + plotH) {
        const i = start + Math.floor(m.x / bw);
        if (i >= start && i < end) idx = i;
        const x = Math.round(xOf(idx)) + 0.5;
        const y = Math.round(m.y) + 0.5;
        ctx.strokeStyle = COL.cross;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(x, padT);
        ctx.lineTo(x, padT + plotH);
        ctx.moveTo(0, y);
        ctx.lineTo(plotW, y);
        ctx.stroke();
        ctx.setLineDash([]);
        roundRect(ctx, plotW + 4, y - 9, axisW - 8, 18, 5);
        ctx.fillStyle = '#3a3a3c';
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.fillText(this.fmt.price(pOf(m.y)), plotW + 10, y + 0.5);
        const tl = this.fmt.time(c[idx].t, d.tf, true);
        ctx.font = '600 11px "Segoe UI Variable Text", "Segoe UI", -apple-system, system-ui, sans-serif';
        const tw = ctx.measureText(tl).width + 16;
        const tx = clamp(x - tw / 2, 0, plotW - tw);
        roundRect(ctx, tx, H - axisH + 5, tw, 18, 5);
        ctx.fillStyle = '#3a3a3c';
        ctx.fill();
        ctx.fillStyle = '#fff';
        ctx.textAlign = 'center';
        ctx.fillText(tl, tx + tw / 2, H - axisH + 14.5);
        ctx.font = FONT;
      }

      // OHLC-Anzeige
      const k = c[idx];
      const prev = idx > 0 ? c[idx - 1].c : k.o;
      const chg = prev ? ((k.c - prev) / prev) * 100 : 0;
      const parts = [['E', this.fmt.price(k.o)], ['H', this.fmt.price(k.h)], ['T', this.fmt.price(k.l)], ['S', this.fmt.price(k.c)]];
      ctx.textAlign = 'left';
      let x = 14;
      const y = 20;
      for (const [lab, val] of parts) {
        ctx.fillStyle = COL.text;
        ctx.fillText(lab, x, y);
        x += ctx.measureText(lab).width + 5;
        ctx.fillStyle = '#f2f2f7';
        ctx.fillText(val, x, y);
        x += ctx.measureText(val).width + 14;
      }
      ctx.fillStyle = chg >= 0 ? COL.up : COL.down;
      ctx.fillText((chg >= 0 ? '+' : '') + chg.toFixed(2).replace('.', ',') + ' %', x, y);

      // Legende
      ctx.textAlign = 'right';
      let lx = plotW - 12;
      for (const [lab, col] of [['EMA 200', COL.ema200], ['EMA 50', COL.ema50], ['EMA 20', COL.ema20]]) {
        ctx.fillStyle = 'rgba(235,235,245,0.6)';
        ctx.fillText(lab, lx, y);
        const w = ctx.measureText(lab).width;
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.arc(lx - w - 8, y, 3.5, 0, Math.PI * 2);
        ctx.fill();
        lx -= w + 26;
      }
    }
  }

  window.CandleChart = CandleChart;
})();
