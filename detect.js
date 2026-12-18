'use strict';
// Finds where a PDF page wants a signature, initials or a date.
// Text labels ("Signature", "By:", "Date") come from the PDF; the blank lines they belong to are found in a render of the page,
// so drawn rules, table borders, underscores and dotted lines all work. Coordinates are PDF points on the page as displayed.
window.SignSpots = (() => {
  const meas = document.createElement('canvas').getContext('2d');
  meas.font = '100px Helvetica, Arial, sans-serif';

  const BLANKS = /(_{2,}|\.{6,}|…{2,}|\s{3,})/;
  const DATE = /^(date|dated|date\s+signed|signed\s+(on|date)|date\s+of\s+sign(ing|ature)|signature\s+date|petsa|fecha)$/i;
  const SIGN = /\b(signature|signatory|signed\s+by|sign\s+here|pirma|lagda|assinatura|unterschrift|firmado\s+por|firma\s+d(el|e))\b|^(signed|sign|firma)$/i;
  const NOT_SIGN = /\bsignature\s+(page|pages|block|card|bond|required|requirements?|below|above)\b|\b(no|without|the|this|any|whose)\s+signature\b/i;
  const INITIAL = /^((your|client|buyer|seller|tenant|landlord|employee|lessee|lessor|borrower)('?s)?\s+)?initials(\s+here)?$|^initial(\s+here)?$/i;
  const BOTH = /\bsignature\s*(\/|&|and)\s*date\b/i;

  // Text runs on the page, split around blanks and grouped into phrases.
  async function phrases(page, vp, lib) {
    const { items } = await page.getTextContent();
    const parts = [], blanks = [];
    let any = false;
    for (const it of items) {
      if (!it.str || !it.str.trim()) continue;
      any = true;
      const [a, b, c, d, e, f] = lib.Util.transform(vp.transform, it.transform);
      if (Math.abs(Math.atan2(b, a)) > 0.05) continue; // sideways text
      const h = Math.hypot(c, d), full = meas.measureText(it.str).width || 1;
      if (!h) continue;
      let at = 0;
      for (const s of it.str.split(BLANKS)) {
        const x0 = e + it.width * meas.measureText(it.str.slice(0, at)).width / full;
        at += s.length;
        const x1 = e + it.width * meas.measureText(it.str.slice(0, at)).width / full;
        if (/^(_{2,}|\.{6,}|…{2,})$/.test(s)) blanks.push({ x0, x1, y: f + h * 0.08 });
        else if (s.trim()) parts.push({ str: s, x0, x1, y: f, h });
      }
    }
    parts.sort((p, q) => p.y - q.y || p.x0 - q.x0);
    const lines = [];
    for (const p of parts) {
      const ln = lines.find(l => Math.abs(l.y - p.y) < 0.4 * Math.max(l.h, p.h));
      if (ln) ln.parts.push(p);
      else lines.push({ y: p.y, h: p.h, parts: [p] });
    }
    const out = [];
    for (const ln of lines) {
      ln.parts.sort((p, q) => p.x0 - q.x0);
      let cur = null;
      for (const p of ln.parts) {
        const gap = cur ? p.x0 - cur.x1 : Infinity;
        const split = cur && blanks.some(b => Math.abs(b.y - p.y) < p.h * 0.6 && b.x0 >= cur.x1 - 3 && b.x1 <= p.x0 + 3);
        if (cur && !split && gap < 0.9 * Math.max(cur.h, p.h)) {
          cur.str += (gap > 0.12 * p.h ? ' ' : '') + p.str;
          cur.x1 = Math.max(cur.x1, p.x1);
          cur.h = Math.max(cur.h, p.h);
        } else {
          cur = { ...p };
          out.push(cur);
        }
      }
    }
    return { text: out, blanks, any };
  }

  function classify(p) {
    const s = p.str.replace(/\s+/g, ' ').trim();
    const colon = /[:：]\s*$/.test(s);
    const t = s.replace(/^[\s(\[*]+|[\s)\]*:：.]+$/g, '');
    if (!t || t.length > 60 || t.split(' ').length > 8) return null;
    if (DATE.test(t)) return { kind: 'date', colon };
    if (INITIAL.test(t)) return { kind: 'initial', colon };
    if (/^by$/i.test(t) && colon) return { kind: 'sign', colon, needLine: true };
    if (/^[xX✗✘✕]$/.test(t)) return { kind: 'sign', colon: true, needLine: true };
    if (SIGN.test(t) && !NOT_SIGN.test(t)) return { kind: 'sign', colon, both: BOTH.test(t) };
    return null;
  }

  // Horizontal rules in the rendered page: solid, or evenly dashed/dotted.
  function rules(dark, w, h, k) {
    const minLen = 55 * k, found = [];
    for (let y = 0; y < h; y++) {
      const segs = [];
      for (let x = 0, r = y * w; x < w; x++) {
        if (!dark[r + x]) continue;
        const s = x;
        while (x < w && dark[r + x]) x++;
        segs.push([s, x]);
      }
      if (!segs.length) continue;
      const add = (x0, x1) => {
        const prev = found.find(f => f.last >= y - 2 && Math.min(f.x1, x1) - Math.max(f.x0, x0) > 0.7 * Math.max(f.x1 - f.x0, x1 - x0));
        if (prev) { prev.last = y; prev.x0 = Math.min(prev.x0, x0); prev.x1 = Math.max(prev.x1, x1); }
        else found.push({ x0, x1, y, last: y });
      };
      // Solid (tiny breaks allowed)
      for (let i = 0; i < segs.length;) {
        let j = i, ink = segs[i][1] - segs[i][0];
        while (j + 1 < segs.length && segs[j + 1][0] - segs[j][1] <= 1.2 * k) { j++; ink += segs[j][1] - segs[j][0]; }
        const len = segs[j][1] - segs[i][0];
        if (len >= minLen && ink / len > 0.9) add(segs[i][0], segs[j][1]);
        i = j + 1;
      }
      // Dashed or dotted: many short marks at an even pitch
      for (let i = 0; i < segs.length;) {
        let j = i;
        while (j + 1 < segs.length && segs[j][1] - segs[j][0] <= 7 * k && segs[j + 1][0] - segs[j][1] <= 6 * k) j++;
        const n = j - i, len = segs[j][1] - segs[i][0];
        if (n >= 10 && len >= minLen) {
          let sum = 0, sq = 0;
          for (let q = i; q < j; q++) { const d = segs[q + 1][0] - segs[q][0]; sum += d; sq += d * d; }
          const m = sum / n;
          if (Math.sqrt(Math.max(0, sq / n - m * m)) / m < 0.18) add(segs[i][0], segs[j][1]);
        }
        i = j + 1;
      }
    }
    return found.filter(f => f.last - f.y <= 3.5 * k).map(f => ({ x0: f.x0 / k, x1: f.x1 / k, y: f.y / k }));
  }

  async function find(page, lib, taken = []) {
    const vp = page.getViewport({ scale: 1 });
    const { text, blanks, any } = await phrases(page, vp, lib);
    const labels = [];
    for (const p of text) { const c = classify(p); if (c) labels.push({ ...p, ...c }); }
    if (!labels.some(l => l.kind !== 'date')) return { spots: [], any };

    // Render once, small, without form widgets.
    const k = Math.min(2, 1400 / vp.width), rv = page.getViewport({ scale: k });
    const cv = document.createElement('canvas');
    cv.width = Math.ceil(rv.width);
    cv.height = Math.ceil(rv.height);
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    await page.render({ canvasContext: ctx, viewport: rv, annotationMode: lib.AnnotationMode.DISABLE }).promise;
    const w = cv.width, h = cv.height, px = ctx.getImageData(0, 0, w, h).data, dark = new Uint8Array(w * h);
    for (let i = 0, j = 0; i < dark.length; i++, j += 4) dark[i] = 0.299 * px[j] + 0.587 * px[j + 1] + 0.114 * px[j + 2] < 165 ? 1 : 0;
    cv.width = cv.height = 0;

    const lines = rules(dark, w, h, k);
    for (const b of blanks) if (b.x1 - b.x0 > 30 && !lines.some(l => Math.abs(l.y - b.y) < 5 && l.x0 < b.x1 - 4 && l.x1 > b.x0 + 4)) lines.push(b);

    const over = (a0, a1, b0, b1) => Math.min(a1, b1) - Math.max(a0, b0);
    // Text typed on a line means it is an underline or already filled in.
    const typed = (x0, x1, y, label) => text.some(t => t !== label && over(t.x0, t.x1, x0, x1) > Math.min(12, (x1 - x0) * 0.15) && t.y <= y + 1 && y - t.y < Math.max(5, t.h * 0.45));
    // Clear height above y, between x0 and x1.
    const roomAbove = (x0, x1, y, label) => {
      let top = Math.max(0, y - 60);
      for (const t of text) if (t !== label && t.y < y - 1 && over(t.x0, t.x1, x0, x1) > 2) top = Math.max(top, t.y + t.h * 0.22);
      for (const l of lines) if (l.y < y - 3 && over(l.x0, l.x1, x0, x1) > 10) top = Math.max(top, l.y + 1);
      return y - top;
    };
    const inked = (x0, x1, y0, y1) => {
      let n = 0, tot = 0;
      for (let y = Math.max(0, Math.round(y0 * k)); y < Math.min(h, Math.round(y1 * k)); y++) for (let x = Math.max(0, Math.round(x0 * k)); x < Math.min(w, Math.round(x1 * k)); x++) { tot++; n += dark[y * w + x]; }
      return tot ? n / tot : 0;
    };

    const spots = [];
    const place = (l, x0, x1, y, room) => {
      const min = l.kind === 'sign' ? 40 : 24;
      if (x1 - x0 < min || room < 9) return false;
      const hgt = Math.min(room - 1, l.kind === 'sign' ? 40 : 22);
      const add = (kind, a, b) => {
        const s = { kind, x: a, w: Math.min(b - a, kind === 'sign' ? 210 : kind === 'date' ? 130 : 70), y: y - hgt, h: hgt, line: y };
        if (inked(s.x + 3, s.x + s.w - 3, s.y + 1, y - 2.5) > 0.012) return; // already signed or stamped
        if (taken.some(r => over(r.x, r.x + r.w, s.x, s.x + s.w) > 4 && over(r.y, r.y + r.h, s.y, s.y + s.h) > 3)) return; // a fillable field covers it
        if (spots.some(o => over(o.x, o.x + o.w, s.x, s.x + s.w) > 0.4 * Math.min(o.w, s.w) && over(o.y, o.y + o.h, s.y, s.y + s.h) > 0.4 * Math.min(o.h, s.h))) return;
        spots.push(s);
      };
      if (l.both && x1 - x0 > 170) { const m = x0 + (x1 - x0) * 0.62; add('sign', x0, m - 6); add('date', m, x1); }
      else add(l.kind, x0, x1);
      return true;
    };
    const nextText = l => Math.min(vp.width * 0.96, ...text.filter(t => t !== l && Math.abs(t.y - l.y) < l.h * 0.6 && t.x0 > l.x1 + 1).map(t => t.x0 - 6));

    const right = l => {
      const end = nextText(l);
      const c = lines.filter(n => n.y - l.y > -0.6 * l.h && n.y - l.y < Math.max(6, 1.1 * l.h) && Math.max(n.x0, l.x1) - l.x1 < 90 && Math.min(n.x1, end) - Math.max(n.x0, l.x1 + 4) > 30)
        .sort((a, b) => Math.max(a.x0, l.x1) - Math.max(b.x0, l.x1) || Math.abs(a.y - l.y) - Math.abs(b.y - l.y))[0];
      if (!c) return false;
      const x0 = Math.max(c.x0, l.x1 + 4), x1 = Math.min(c.x1, end);
      return !typed(x0, x1, c.y, l) && place(l, x0, x1, c.y, roomAbove(x0, x1, c.y, l));
    };
    const above = l => {
      const c = lines.filter(n => l.y - n.y > 0.5 * l.h && l.y - n.y < 4.5 * l.h && over(n.x0, n.x1, l.x0, l.x1) > 0.5 * (l.x1 - l.x0)).sort((a, b) => b.y - a.y)[0];
      if (!c) return false;
      // A rule running across several columns belongs to the label only up to the next label.
      const x0 = Math.max(c.x0, ...text.filter(t => t !== l && Math.abs(t.y - l.y) < l.h * 0.6 && t.x1 < l.x0 - 12 && t.x1 > c.x0).map(t => t.x1 + 12)), x1 = Math.min(c.x1, Math.max(nextText(l), l.x1));
      return !typed(x0, x1, c.y, l) && place(l, x0, x1, c.y, roomAbove(x0, x1, c.y, l));
    };
    const below = l => {
      const c = lines.filter(n => n.y - l.y > 10 && n.y - l.y < 64 && over(n.x0, n.x1, l.x0, l.x1) > 0.5 * (l.x1 - l.x0)).sort((a, b) => a.y - b.y)[0];
      if (!c || text.some(t => t !== l && t.y > l.y + 1 && t.y <= c.y + 1 && over(t.x0, t.x1, c.x0, c.x1) > 4)) return false;
      const x1 = Math.min(c.x1, Math.max(nextText(l), l.x1));
      return place(l, Math.max(c.x0, l.x0 - 4), x1, c.y, Math.min(c.y - l.y - l.h * 0.25, 60));
    };
    const open = l => { // "Signature:" followed by empty space and no line at all
      const x0 = l.x1 + 6, x1 = Math.min(nextText(l), x0 + 190);
      return l.colon && x1 - x0 > 90 && place(l, x0, x1, l.y + 2, Math.min(34, roomAbove(x0, x1, l.y + 2, l)));
    };

    labels.sort((a, b) => (a.kind === 'date') - (b.kind === 'date'));
    for (const l of labels) {
      if (l.needLine) right(l);
      else if (l.colon) right(l) || below(l) || open(l) || above(l);
      else above(l) || right(l) || below(l);
    }
    if (!spots.some(s => s.kind !== 'date')) return { spots: [], any };
    spots.sort((a, b) => a.line - b.line || a.x - b.x);
    return { spots, any };
  }

  return { find, classify };
})();
