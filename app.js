'use strict';
{
  /* ---------- Basics ---------- */
  const $ = s => document.querySelector(s);
  const LIB = {
    pdfjs: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js',
    worker: 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js',
    pdflib: 'https://cdnjs.cloudflare.com/ajax/libs/pdf-lib/1.17.1/pdf-lib.min.js'
  };
  const X_ICON = '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';
  const FONTS = [
    { f: 'Mrs Saint Delafield', s: 1.3 },
    { f: 'Herr Von Muellerhoff', s: 1.25 },
    { f: 'Homemade Apple', s: 0.7 }
  ];
  const S = { mode: 'photo', font: 0, result: null, sigs: [], items: [], sel: null, undo: [], redo: [], doc: null };

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  let counter = 0;
  const uid = () => 'k' + (++counter).toString(36) + Math.random().toString(36).slice(2, 7);
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const loadImg = url => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
  const fontsReady = list => Promise.race([Promise.all(list.map(f => document.fonts.load(f).catch(() => null))), wait(3000)]);
  const today = () => new Intl.DateTimeFormat(undefined, { dateStyle: 'long' }).format(new Date());

  const loaded = {};
  function need(url) {
    if (!loaded[url]) {
      loaded[url] = new Promise((res, rej) => {
        const s = document.createElement('script');
        s.src = url;
        s.onload = res;
        s.onerror = () => { delete loaded[url]; s.remove(); rej(Object.assign(new Error('Library failed to load'), { lib: true })); };
        document.head.append(s);
      });
    }
    return loaded[url];
  }

  const toastEl = $('#toast');
  let toastT;
  function toast(msg, bad) {
    toastEl.textContent = msg;
    toastEl.classList.toggle('bad', !!bad);
    toastEl.classList.add('on');
    clearTimeout(toastT);
    toastT = setTimeout(() => toastEl.classList.remove('on'), bad ? 7000 : 3200);
  }
  function busy(btn, on) {
    btn.disabled = on;
    btn.classList.toggle('busy', on);
    btn.setAttribute('aria-busy', on ? 'true' : 'false');
  }
  function saveFile(name, blob) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  /* ---------- Ink ---------- */
  const customInk = $('#customInk');
  function ink(forPhoto) {
    const v = document.querySelector('input[name=ink]:checked')?.value || '#111111';
    if (v === 'custom') return customInk.value;
    if (v === 'orig') return forPhoto ? 'orig' : '#111111';
    return v;
  }
  const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));

  // Crop a canvas to the bounding box of its visible pixels.
  function trim(cv, padFrac = 0.04) {
    const w = cv.width, h = cv.height;
    if (!w || !h) return null;
    const d = cv.getContext('2d').getImageData(0, 0, w, h).data;
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (d[(y * w + x) * 4 + 3] > 12) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    if (x1 < 0) return null;
    const p = Math.round(Math.max(x1 - x0, y1 - y0) * padFrac) + 2;
    x0 = Math.max(0, x0 - p); y0 = Math.max(0, y0 - p);
    x1 = Math.min(w - 1, x1 + p); y1 = Math.min(h - 1, y1 + p);
    const o = document.createElement('canvas');
    o.width = x1 - x0 + 1;
    o.height = y1 - y0 + 1;
    o.getContext('2d').drawImage(cv, x0, y0, o.width, o.height, 0, 0, o.width, o.height);
    return o;
  }

  /* ---------- Photo extraction ---------- */
  const src = $('#src');
  const sctx = src.getContext('2d', { willReadFrequently: true });
  const stage = $('#stage');
  const cropEl = $('#crop');
  let crop = null;

  function extract() {
    const c = crop || { x: 0, y: 0, w: src.width, h: src.height };
    const w = Math.round(c.w), h = Math.round(c.h);
    if (w < 4 || h < 4) return null;
    const img = sctx.getImageData(Math.round(c.x), Math.round(c.y), w, h);
    const d = img.data, n = w * h;

    // Luminance
    const L = new Float32Array(n);
    for (let i = 0, j = 0; i < n; i++, j += 4) L[i] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];

    // Paper brightness, estimated per block (max ignores ink), widened and smoothed.
    const B = Math.max(8, Math.round(Math.max(w, h) / 48));
    const gw = Math.ceil(w / B), gh = Math.ceil(h / B);
    const G = new Float32Array(gw * gh);
    for (let y = 0; y < h; y++) {
      const r = ((y / B) | 0) * gw;
      for (let x = 0; x < w; x++) {
        const k = r + ((x / B) | 0), v = L[y * w + x];
        if (v > G[k]) G[k] = v;
      }
    }
    const nb = (A, fn) => {
      const O = new Float32Array(gw * gh);
      for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) {
        const vals = [];
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx >= 0 && yy >= 0 && xx < gw && yy < gh) vals.push(A[yy * gw + xx]);
        }
        O[y * gw + x] = fn(vals);
      }
      return O;
    };
    const BG = nb(nb(G, v => Math.max(...v)), v => v.reduce((a, b) => a + b, 0) / v.length);

    // Alpha from darkness relative to the local paper.
    const thr = 0.62 + (+$('#thr').value / 100) * 0.32;
    const soft = 0.1;
    const a = new Float32Array(n);
    for (let y = 0; y < h; y++) {
      const gy = clamp((y + 0.5) / B - 0.5, 0, gh - 1), ya = gy | 0, yb = Math.min(gh - 1, ya + 1), fy = gy - ya;
      for (let x = 0; x < w; x++) {
        const gx = clamp((x + 0.5) / B - 0.5, 0, gw - 1), xa = gx | 0, xb = Math.min(gw - 1, xa + 1), fx = gx - xa;
        const bg = (BG[ya * gw + xa] * (1 - fx) + BG[ya * gw + xb] * fx) * (1 - fy) +
                   (BG[yb * gw + xa] * (1 - fx) + BG[yb * gw + xb] * fx) * fy;
        const ratio = L[y * w + x] / Math.max(bg, 24);
        a[y * w + x] = clamp((thr - ratio) / soft, 0, 1);
      }
    }

    const cl = +$('#clean').value;
    if (cl > 0) removeSpecks(a, w, h, Math.max(3, Math.round((cl / 100) ** 2 * n * 0.002)));

    const col = ink(true);
    const k = col === 'orig' ? null : rgb(col);
    for (let i = 0, j = 0; i < n; i++, j += 4) {
      if (k) { d[j] = k[0]; d[j + 1] = k[1]; d[j + 2] = k[2]; }
      d[j + 3] = Math.round(a[i] * 255);
    }
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    out.getContext('2d').putImageData(img, 0, 0);
    return trim(out);
  }

  // Drop connected blobs smaller than `min` pixels (paper grain, dust).
  function removeSpecks(a, w, h, min) {
    const n = w * h, seen = new Uint8Array(n), stack = new Int32Array(n), comp = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      if (seen[i] || a[i] <= 0.02) continue;
      let sp = 0, cnt = 0;
      stack[sp++] = i;
      seen[i] = 1;
      while (sp) {
        const p = stack[--sp];
        comp[cnt++] = p;
        const x = p % w, y = (p - x) / w;
        for (let dy = -1; dy <= 1; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= h) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= w) continue;
            const q = yy * w + xx;
            if (!seen[q] && a[q] > 0.02) { seen[q] = 1; stack[sp++] = q; }
          }
        }
      }
      if (cnt < min) for (let k = 0; k < cnt; k++) a[comp[k]] = 0;
    }
  }

  function showCrop() {
    cropEl.hidden = !crop;
    if (!crop) return;
    cropEl.style.left = (crop.x / src.width) * 100 + '%';
    cropEl.style.top = (crop.y / src.height) * 100 + '%';
    cropEl.style.width = (crop.w / src.width) * 100 + '%';
    cropEl.style.height = (crop.h / src.height) * 100 + '%';
  }

  stage.addEventListener('pointerdown', e => {
    if (!src.width || e.button > 0) return;
    e.preventDefault();
    stage.setPointerCapture(e.pointerId);
    const r = src.getBoundingClientRect(), sc = src.width / r.width;
    const p0 = { x: clamp((e.clientX - r.left) * sc, 0, src.width), y: clamp((e.clientY - r.top) * sc, 0, src.height) };
    let dragged = false;
    const mv = ev => {
      const x = clamp((ev.clientX - r.left) * sc, 0, src.width), y = clamp((ev.clientY - r.top) * sc, 0, src.height);
      if (!dragged && Math.hypot(x - p0.x, y - p0.y) < 6) return;
      dragged = true;
      crop = { x: Math.min(p0.x, x), y: Math.min(p0.y, y), w: Math.abs(x - p0.x), h: Math.abs(y - p0.y) };
      showCrop();
    };
    const up = () => {
      stage.removeEventListener('pointermove', mv);
      stage.removeEventListener('pointerup', up);
      stage.removeEventListener('pointercancel', up);
      if (!dragged) return;
      if (crop && (crop.w < 12 || crop.h < 12)) crop = null;
      showCrop();
      refresh();
    };
    stage.addEventListener('pointermove', mv);
    stage.addEventListener('pointerup', up);
    stage.addEventListener('pointercancel', up);
  });

  $('#resetCrop').onclick = () => { crop = null; showCrop(); refresh(); };
  $('#pickPhoto').onclick = () => $('#photoFile').click();
  $('#photoFile').onchange = e => { if (e.target.files[0]) loadPhoto(e.target.files[0]); e.target.value = ''; };

  async function loadPhoto(file) {
    if (!file.type.startsWith('image/')) { toast('Choose a photo (JPG, PNG or WebP) of your signature.', true); return; }
    const url = URL.createObjectURL(file);
    try {
      const im = await loadImg(url);
      const s = Math.min(1, 1600 / Math.max(im.naturalWidth, im.naturalHeight));
      src.width = Math.round(im.naturalWidth * s);
      src.height = Math.round(im.naturalHeight * s);
      sctx.drawImage(im, 0, 0, src.width, src.height);
      crop = null;
      showCrop();
      $('#photoHint').textContent = 'Drag across the photo to crop to your signature. Adjust the sliders until the preview is clean.';
      if (S.mode !== 'photo') setMode('photo');
      else refresh();
    } catch {
      toast("That photo couldn't be opened. Try a JPG or PNG.", true);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  for (const id of ['thr', 'clean']) {
    const inp = $('#' + id), out = $('#' + id + 'V');
    inp.addEventListener('input', () => { out.textContent = inp.value + '%'; refresh(); });
  }

  /* ---------- Draw ---------- */
  const pad = $('#pad');
  const pctx = pad.getContext('2d');
  let strokes = [], stroke = null;
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

  function paint(ctx, color, base) {
    ctx.strokeStyle = ctx.fillStyle = color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const s of strokes) {
      if (s.length < 2) {
        ctx.beginPath();
        ctx.arc(s[0].x, s[0].y, base / 2, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      let lw = base;
      for (let i = 1; i < s.length; i++) {
        const a = s[i - 1], b = s[i];
        const v = Math.hypot(b.x - a.x, b.y - a.y) / Math.max(1, b.t - a.t);
        const target = b.p ? base * (0.35 + b.p * 1.3) : base * clamp(1.4 - v * 0.22, 0.45, 1.4);
        lw = lw * 0.7 + target * 0.3;
        const m0 = i > 1 ? mid(s[i - 2], a) : a, m1 = mid(a, b);
        ctx.lineWidth = lw;
        ctx.beginPath();
        ctx.moveTo(m0.x, m0.y);
        ctx.quadraticCurveTo(a.x, a.y, m1.x, m1.y);
        ctx.stroke();
      }
      const a = s[s.length - 2], b = s[s.length - 1], m = mid(a, b);
      ctx.beginPath();
      ctx.moveTo(m.x, m.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
  }
  function drawPad() {
    pctx.clearRect(0, 0, pad.width, pad.height);
    paint(pctx, ink(false), +$('#pen').value);
  }
  function padPt(e) {
    const r = pad.getBoundingClientRect();
    return {
      x: (e.clientX - r.left) * pad.width / r.width,
      y: (e.clientY - r.top) * pad.height / r.height,
      t: e.timeStamp,
      p: e.pointerType === 'pen' ? e.pressure : 0
    };
  }
  pad.addEventListener('pointerdown', e => {
    if (e.button > 0) return;
    e.preventDefault();
    pad.setPointerCapture(e.pointerId);
    stroke = [padPt(e)];
    strokes.push(stroke);
    drawPad();
  });
  pad.addEventListener('pointermove', e => {
    if (!stroke) return;
    const list = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    for (const c of list.length ? list : [e]) stroke.push(padPt(c));
    drawPad();
  });
  const endStroke = () => { if (!stroke) return; stroke = null; refresh(); };
  pad.addEventListener('pointerup', endStroke);
  pad.addEventListener('pointercancel', endStroke);
  $('#clearPad').onclick = () => { strokes = []; drawPad(); refresh(); };
  $('#pen').addEventListener('input', () => { drawPad(); refresh(); });

  function drawResult() {
    if (!strokes.length) return null;
    const cv = document.createElement('canvas');
    cv.width = pad.width;
    cv.height = pad.height;
    paint(cv.getContext('2d'), ink(false), +$('#pen').value);
    return trim(cv);
  }

  /* ---------- Type ---------- */
  const nameIn = $('#name');
  const fontsBox = $('#fonts');
  const fontBtns = FONTS.map((o, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'fopt';
    b.setAttribute('role', 'radio');
    b.setAttribute('aria-label', `Handwriting style ${i + 1}`);
    b.style.fontFamily = `"${o.f}", cursive`;
    b.style.fontSize = Math.round(34 * o.s) + 'px';
    b.onclick = () => pickFont(i);
    fontsBox.append(b);
    return b;
  });
  function renderFonts() {
    const t = nameIn.value.trim() || 'Your name';
    fontBtns.forEach((b, i) => {
      b.textContent = t;
      b.setAttribute('aria-checked', i === S.font ? 'true' : 'false');
      b.tabIndex = i === S.font ? 0 : -1;
    });
  }
  function pickFont(i, focus) {
    S.font = i;
    renderFonts();
    if (focus) fontBtns[i].focus();
    refresh();
  }
  fontsBox.addEventListener('keydown', e => {
    const d = ['ArrowRight', 'ArrowDown'].includes(e.key) ? 1 : ['ArrowLeft', 'ArrowUp'].includes(e.key) ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    pickFont((S.font + d + FONTS.length) % FONTS.length, true);
  });
  nameIn.addEventListener('input', () => { renderFonts(); refresh(); });

  function typeResult() {
    const t = nameIn.value.trim();
    if (!t) return null;
    const o = FONTS[S.font], size = Math.round(130 * o.s), font = `${size}px "${o.f}", cursive`;
    const cv = document.createElement('canvas'), c = cv.getContext('2d');
    c.font = font;
    const w = c.measureText(t).width;
    cv.width = Math.ceil(w + size * 1.6);
    cv.height = Math.ceil(size * 2.2);
    c.font = font;
    c.fillStyle = ink(false);
    c.textBaseline = 'middle';
    c.fillText(t, size * 0.8, cv.height / 2);
    return trim(cv);
  }

  /* ---------- Result preview ---------- */
  const resImg = $('#res');
  const resMsg = $('#resMsg');
  const EMPTY = {
    photo: 'No ink found. Raise the sensitivity, or crop closer to the signature.',
    draw: 'Sign in the box above with your mouse, finger or pen.',
    type: 'Type your name above.'
  };
  let rq = 0, seq = 0;
  function refresh() {
    cancelAnimationFrame(rq);
    rq = requestAnimationFrame(run);
  }
  async function run() {
    const my = ++seq;
    let cv = null;
    try {
      if (S.mode === 'photo') cv = src.width ? extract() : null;
      else if (S.mode === 'draw') cv = drawResult();
      else {
        await fontsReady([`40px "${FONTS[S.font].f}"`]);
        if (my !== seq) return;
        cv = typeResult();
      }
    } catch (err) {
      console.error(err);
    }
    if (my === seq) setResult(cv);
  }
  function setResult(cv) {
    if (!cv) {
      S.result = null;
      resImg.hidden = true;
      resMsg.textContent = EMPTY[S.mode];
    } else {
      S.result = { url: cv.toDataURL('image/png'), w: cv.width, h: cv.height, saved: null };
      resImg.src = S.result.url;
      resImg.hidden = false;
      resMsg.textContent = `Transparent PNG, ${cv.width} × ${cv.height} px. Press Place, or drag it onto a page.`;
    }
    $('#place').disabled = $('#savePng').disabled = !S.result;
  }

  /* ---------- Tabs ---------- */
  const tabs = [...document.querySelectorAll('[role=tab]')];
  function setMode(m, focus) {
    S.mode = m;
    for (const t of tabs) {
      const on = t.dataset.m === m;
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.tabIndex = on ? 0 : -1;
      $('#' + t.getAttribute('aria-controls')).hidden = !on;
      if (on && focus) t.focus();
    }
    $('#origSw').hidden = m !== 'photo';
    const checked = document.querySelector('input[name=ink]:checked');
    if (m !== 'photo' && checked?.value === 'orig') document.querySelector('input[name=ink][value="#111111"]').checked = true;
    if (m === 'draw') drawPad();
    refresh();
  }
  tabs.forEach((t, i) => {
    t.onclick = () => setMode(t.dataset.m);
    t.onkeydown = e => {
      const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!d) return;
      e.preventDefault();
      setMode(tabs[(i + d + tabs.length) % tabs.length].dataset.m, true);
    };
  });
  for (const r of document.querySelectorAll('input[name=ink]')) r.addEventListener('change', () => { drawPad(); refresh(); });
  customInk.addEventListener('input', () => {
    document.querySelector('input[name=ink][value=custom]').checked = true;
    drawPad();
    refresh();
  });

  /* ---------- Saved signatures ---------- */
  const tray = $('#tray');
  const keep = $('#keep');

  function persist() {
    try {
      if (keep.checked) {
        const list = S.sigs.filter(s => !s.sample).slice(0, 12).map(({ id, url, w, h }) => ({ id, url, w, h }));
        localStorage.setItem('sigx.sigs', JSON.stringify(list));
      } else {
        localStorage.removeItem('sigx.sigs');
      }
    } catch {
      toast("Couldn't keep signatures in this browser. Storage may be full or blocked.", true);
    }
  }
  function loadKept() {
    try {
      keep.checked = localStorage.getItem('sigx.keep') === '1';
      if (!keep.checked) return;
      const list = JSON.parse(localStorage.getItem('sigx.sigs') || '[]');
      S.sigs = list.filter(s => s && typeof s.url === 'string' && s.url.startsWith('data:image/png') && s.w > 0 && s.h > 0);
    } catch { /* storage unavailable: start empty */ }
  }
  keep.addEventListener('change', () => {
    try { localStorage.setItem('sigx.keep', keep.checked ? '1' : '0'); } catch { /* ignore */ }
    persist();
    toast(keep.checked ? 'Saved signatures will stay in this browser.' : 'Saved signatures will be forgotten when you close the page.');
  });

  function storeResult() {
    const r = S.result;
    if (!r) return null;
    if (r.saved && S.sigs.includes(r.saved)) return r.saved;
    const s = { id: uid(), url: r.url, w: r.w, h: r.h };
    S.sigs.unshift(s);
    r.saved = s;
    persist();
    renderTray();
    return s;
  }

  function renderTray() {
    tray.textContent = '';
    if (!S.sigs.length) {
      const li = document.createElement('li');
      li.className = 'empty';
      li.textContent = 'Signatures you place are kept here for reuse.';
      tray.append(li);
      return;
    }
    for (const s of S.sigs) {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'thumb';
      b.draggable = true;
      b.dataset.id = s.id;
      b.setAttribute('aria-label', 'Place this signature on the page in view');
      const im = new Image();
      im.src = s.url;
      im.alt = '';
      b.append(im);
      const x = document.createElement('button');
      x.type = 'button';
      x.className = 'x';
      x.dataset.rm = s.id;
      x.setAttribute('aria-label', 'Delete this saved signature');
      x.innerHTML = X_ICON;
      li.append(b, x);
      tray.append(li);
    }
  }

  tray.addEventListener('click', e => {
    const rm = e.target.closest('[data-rm]');
    if (rm) {
      S.sigs = S.sigs.filter(s => s.id !== rm.dataset.rm);
      persist();
      renderTray();
      (tray.querySelector('.thumb') || keep).focus();
      return;
    }
    const b = e.target.closest('.thumb');
    if (!b) return;
    const s = S.sigs.find(x => x.id === b.dataset.id);
    if (s) placeSig(s);
  });
  tray.addEventListener('dragstart', e => {
    const b = e.target.closest('.thumb');
    if (!b) return;
    e.dataTransfer.setData('application/x-sig', b.dataset.id);
    e.dataTransfer.effectAllowed = 'copy';
  });
  resImg.addEventListener('dragstart', e => {
    const s = storeResult();
    if (!s) { e.preventDefault(); return; }
    e.dataTransfer.setData('application/x-sig', s.id);
    e.dataTransfer.effectAllowed = 'copy';
  });

  $('#place').onclick = () => { const s = storeResult(); if (s) placeSig(s); };
  $('#savePng').onclick = async () => {
    if (!S.result) return;
    const blob = await (await fetch(S.result.url)).blob();
    saveFile('signature.png', blob);
  };

  /* ---------- Document ---------- */
  const pagesEl = $('#pages');
  const docEl = $('#doc');
  const pageObserver = new IntersectionObserver(entries => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      pageObserver.unobserve(en.target);
      renderPage(+en.target.dataset.i);
    }
  }, { rootMargin: '400px 0px' });

  function setDoc(d) {
    const old = S.doc;
    if (old) {
      for (const p of old.pages) if (p.url) URL.revokeObjectURL(p.url);
      if (old.pdf) old.pdf.destroy();
    }
    S.doc = d;
    S.items = [];
    S.undo = [];
    S.redo = [];
    S.sel = null;
    const np = d.pages.length;
    $('#docName').textContent = d.name;
    $('#docSub').textContent = d.kind === 'sample'
      ? 'Sample document. Open your own PDF or photo to sign it.'
      : `${np} page${np > 1 ? 's' : ''} · ${d.kind === 'pdf' ? 'PDF' : 'Image'}`;
    $('#png').hidden = d.kind === 'pdf';
    buildPages();
    docEl.scrollTop = 0;
  }

  function buildPages() {
    pageObserver.disconnect();
    pagesEl.textContent = '';
    const np = S.doc.pages.length;
    S.doc.pages.forEach((p, i) => {
      const fig = document.createElement('figure');
      fig.className = 'pg';
      const page = document.createElement('div');
      page.className = 'page';
      page.dataset.i = i;
      page.style.aspectRatio = `${p.w} / ${p.h}`;
      const layer = document.createElement('div');
      layer.className = 'layer';
      page.append(layer);
      const cap = document.createElement('figcaption');
      cap.textContent = `Page ${i + 1} of ${np}`;
      fig.append(page, cap);
      pagesEl.append(fig);
      p.el = page;
      p.layer = layer;
      p.done = false;
      if (p.img) renderPage(i); // images are already decoded; only PDF pages render lazily
      else pageObserver.observe(page);
    });
    renderItems();
  }

  async function renderPage(i) {
    const p = S.doc.pages[i];
    if (!p || p.done) return;
    p.done = true;
    if (p.img) {
      const im = p.img.cloneNode();
      im.className = 'sheet';
      im.alt = `Page ${i + 1}`;
      im.draggable = false;
      p.el.prepend(im);
      return;
    }
    try {
      const target = Math.min(2400, (p.el.clientWidth || 800) * Math.min(2, window.devicePixelRatio || 1) * 1.25);
      const vp = p.proxy.getViewport({ scale: target / p.w });
      const cv = document.createElement('canvas');
      cv.className = 'sheet';
      cv.width = Math.ceil(vp.width);
      cv.height = Math.ceil(vp.height);
      cv.setAttribute('role', 'img');
      cv.setAttribute('aria-label', `Page ${i + 1}`);
      p.el.prepend(cv);
      await p.proxy.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
    } catch (err) {
      console.error(err);
      toast(`Page ${i + 1} couldn't be drawn, but you can still sign it.`, true);
    }
  }

  $('#openDoc').onclick = () => $('#docFile').click();
  $('#docFile').onchange = e => { openFiles(e.target.files); e.target.value = ''; };

  async function openFiles(list) {
    const files = [...list];
    if (!files.length) return;
    const pdf = files.find(f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
    const btn = $('#openDoc');
    busy(btn, true);
    try {
      if (pdf) {
        await need(LIB.pdfjs);
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = LIB.worker;
        const bytes = await pdf.arrayBuffer();
        const doc = await window.pdfjsLib.getDocument({ data: new Uint8Array(bytes.slice(0)) }).promise;
        const pages = [];
        for (let i = 1; i <= doc.numPages; i++) {
          const pg = await doc.getPage(i);
          const vp = pg.getViewport({ scale: 1 });
          pages.push({ proxy: pg, w: vp.width, h: vp.height });
        }
        setDoc({ kind: 'pdf', name: pdf.name, file: pdf.name.replace(/\.pdf$/i, ''), bytes, pdf: doc, pages });
        if (files.length > 1) toast('Opened the PDF. Other files were skipped.');
      } else {
        const imgs = files.filter(f => f.type.startsWith('image/'));
        if (!imgs.length) throw Object.assign(new Error('Unsupported type'), { badType: true });
        const pages = [];
        for (const f of imgs) {
          const url = URL.createObjectURL(f);
          try {
            const img = await loadImg(url);
            pages.push({ img, url, w: 612, h: 612 * img.naturalHeight / img.naturalWidth });
          } catch {
            URL.revokeObjectURL(url);
          }
        }
        if (!pages.length) throw Object.assign(new Error('Image failed'), { badImg: true });
        setDoc({ kind: 'images', name: imgs.length > 1 ? `${imgs[0].name} + ${imgs.length - 1} more` : imgs[0].name, file: imgs[0].name.replace(/\.[^.]+$/, ''), pages });
      }
    } catch (err) {
      console.error(err);
      toast(err.lib ? "Couldn't load the PDF reader. Check your connection, then try again."
        : err.name === 'PasswordException' ? 'This PDF is password-protected. Remove the password, then open it again.'
        : err.badType ? 'Open a PDF, JPG, PNG or WebP file.'
        : err.badImg ? "That image couldn't be opened. Try a JPG or PNG."
        : "That PDF couldn't be opened. It may be damaged.", true);
    } finally {
      busy(btn, false);
    }
  }

  /* ---------- Placed items ---------- */
  const snap = () => S.items.map(o => ({ ...o }));
  function commit(fn) {
    S.undo.push(snap());
    if (S.undo.length > 100) S.undo.shift();
    S.redo = [];
    fn();
    renderItems();
  }
  function undo() {
    if (!S.undo.length) return;
    S.redo.push(snap());
    S.items = S.undo.pop();
    if (!S.items.some(o => o.id === S.sel)) S.sel = null;
    renderItems();
  }
  function redo() {
    if (!S.redo.length) return;
    S.undo.push(snap());
    S.items = S.redo.pop();
    if (!S.items.some(o => o.id === S.sel)) S.sel = null;
    renderItems();
  }
  $('#undo').onclick = undo;
  $('#redo').onclick = redo;
  function updUndo() {
    $('#undo').disabled = !S.undo.length;
    $('#redo').disabled = !S.redo.length;
  }

  const pos = (el, it) => {
    el.style.left = it.x * 100 + '%';
    el.style.top = it.y * 100 + '%';
    el.style.width = it.w * 100 + '%';
    el.style.height = it.h * 100 + '%';
  };

  function renderItems() {
    const focused = document.activeElement?.closest?.('.item')?.dataset.id;
    for (const p of S.doc.pages) p.layer.textContent = '';
    for (const it of S.items) {
      const p = S.doc.pages[it.page];
      if (!p) continue;
      const el = document.createElement('div');
      el.className = 'item' + (it.id === S.sel ? ' sel' : '');
      el.dataset.id = it.id;
      el.tabIndex = 0;
      el.setAttribute('role', 'group');
      el.setAttribute('aria-label', `${it.stamp ? 'Text' : 'Signature'} on page ${it.page + 1}. Arrow keys move it, plus and minus resize it, Delete removes it.`);
      pos(el, it);
      const im = new Image();
      im.src = it.url;
      im.alt = '';
      im.draggable = false;
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'del';
      del.setAttribute('aria-label', 'Remove');
      del.innerHTML = X_ICON;
      const grip = document.createElement('span');
      grip.className = 'grip';
      grip.setAttribute('aria-hidden', 'true');
      el.append(im, del, grip);
      p.layer.append(el);
    }
    if (focused) pagesEl.querySelector(`.item[data-id="${focused}"]`)?.focus({ preventScroll: true });
    updUndo();
  }

  function select(id) {
    S.sel = id;
    for (const el of pagesEl.querySelectorAll('.item')) el.classList.toggle('sel', el.dataset.id === id);
  }
  function removeItem(id) {
    commit(() => { S.items = S.items.filter(o => o.id !== id); });
    S.sel = null;
    toast('Removed. Press Ctrl+Z to undo.');
  }

  function viewport() {
    const r = docEl.getBoundingClientRect();
    return { top: Math.max(r.top, 0), bottom: Math.min(r.bottom, window.innerHeight) };
  }
  function curPage() {
    const v = viewport();
    let best = 0, bestV = -Infinity;
    S.doc.pages.forEach((p, i) => {
      const r = p.el.getBoundingClientRect();
      const vis = Math.min(r.bottom, v.bottom) - Math.max(r.top, v.top);
      if (vis > bestV) { bestV = vis; best = i; }
    });
    return best;
  }
  function visibleMid(i) {
    const v = viewport(), r = S.doc.pages[i].el.getBoundingClientRect();
    const t = Math.max(r.top, v.top), b = Math.min(r.bottom, v.bottom);
    return b > t ? clamp(((t + b) / 2 - r.top) / r.height, 0.1, 0.9) : 0.5;
  }

  function makeItem(s, pi, at) {
    const pg = S.doc.pages[pi];
    let w = s.stamp ? s.pt / pg.w : 0.25;
    let h = w * (pg.w / pg.h) * (s.h / s.w);
    if (h > 0.25) { w *= 0.25 / h; h = 0.25; }
    const cx = at ? at.x : 0.5, cy = at ? at.y : visibleMid(pi);
    const x = clamp(cx - w / 2, 0, 1 - w);
    let y = clamp(cy - h / 2, 0, 1 - h);
    if (!at) {
      // Don't stack a new item on top of one already placed here.
      for (let n = 0; n < 8; n++) {
        const hit = S.items.find(o => o.page === pi && o.y < y + h && y < o.y + o.h && o.x < x + w && x < o.x + o.w);
        if (!hit) break;
        y = hit.y + hit.h + 0.012;
        if (y + h > 1) { y = clamp(cy - h / 2, 0, 1 - h); break; }
      }
    }
    return { id: uid(), page: pi, url: s.url, stamp: !!s.stamp, w, h, x, y };
  }
  function placeSig(s, pi, at) {
    if (!S.doc) return;
    if (pi === undefined) pi = curPage();
    const it = makeItem(s, pi, at);
    commit(() => S.items.push(it));
    select(it.id);
    const el = pagesEl.querySelector(`.item[data-id="${it.id}"]`);
    if (el) {
      el.focus({ preventScroll: true });
      el.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    }
  }

  function stamp(text) {
    const size = 64;
    const font = `500 ${size}px Inter, system-ui, sans-serif`;
    const cv = document.createElement('canvas'), c = cv.getContext('2d');
    c.font = font;
    cv.width = Math.ceil(c.measureText(text).width + 12);
    cv.height = Math.ceil(size * 1.35);
    c.font = font;
    c.fillStyle = ink(false);
    c.textBaseline = 'middle';
    c.fillText(text, 6, cv.height / 2);
    return { url: cv.toDataURL('image/png'), w: cv.width, h: cv.height, stamp: true, pt: cv.width * 11 / size };
  }
  $('#addDate').onclick = () => placeSig(stamp(today()));
  $('#textForm').addEventListener('submit', e => {
    e.preventDefault();
    const t = $('#txt').value.trim();
    if (!t) { $('#txt').focus(); toast('Type the text you want to add first.'); return; }
    placeSig(stamp(t));
    $('#txt').value = '';
  });

  // Move, resize, select, delete
  pagesEl.addEventListener('pointerdown', e => {
    if (e.button > 0 || e.target.closest('.del')) return;
    const el = e.target.closest('.item');
    if (!el) { if (e.target.closest('.page')) select(null); return; }
    e.preventDefault();
    const it = S.items.find(o => o.id === el.dataset.id);
    if (!it) return;
    select(it.id);
    el.focus({ preventScroll: true });
    const rect = el.parentElement.getBoundingClientRect();
    const grip = !!e.target.closest('.grip');
    const before = snap();
    const st = { x: it.x, y: it.y, w: it.w, h: it.h, cx: e.clientX, cy: e.clientY };
    let moved = false;
    el.setPointerCapture(e.pointerId);
    const mv = ev => {
      if (!moved && Math.abs(ev.clientX - st.cx) + Math.abs(ev.clientY - st.cy) < 3) return;
      moved = true;
      const dx = (ev.clientX - st.cx) / rect.width, dy = (ev.clientY - st.cy) / rect.height;
      if (grip) {
        const ratio = st.h / st.w;
        let w = clamp(st.w + dx, 0.03, 1 - st.x), h = w * ratio;
        if (st.y + h > 1) { h = 1 - st.y; w = h / ratio; }
        it.w = w;
        it.h = h;
      } else {
        it.x = clamp(st.x + dx, 0, 1 - it.w);
        it.y = clamp(st.y + dy, 0, 1 - it.h);
      }
      pos(el, it);
    };
    const up = () => {
      el.removeEventListener('pointermove', mv);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      if (moved) {
        S.undo.push(before);
        S.redo = [];
        updUndo();
      }
    };
    el.addEventListener('pointermove', mv);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  });
  pagesEl.addEventListener('click', e => {
    const del = e.target.closest('.del');
    if (del) removeItem(del.closest('.item').dataset.id);
  });
  pagesEl.addEventListener('focusin', e => {
    const el = e.target.closest('.item');
    if (el) select(el.dataset.id);
  });
  pagesEl.addEventListener('keydown', e => {
    const el = e.target.closest('.item');
    if (!el || e.target !== el) return;
    const it = S.items.find(o => o.id === el.dataset.id);
    if (!it) return;
    const step = e.shiftKey ? 0.02 : 0.004;
    let dx = 0, dy = 0, ds = 0;
    switch (e.key) {
      case 'ArrowLeft': dx = -step; break;
      case 'ArrowRight': dx = step; break;
      case 'ArrowUp': dy = -step; break;
      case 'ArrowDown': dy = step; break;
      case '+': case '=': ds = 1.05; break;
      case '-': case '_': ds = 1 / 1.05; break;
      case 'Delete': case 'Backspace': e.preventDefault(); removeItem(it.id); return;
      case 'Escape': select(null); el.blur(); return;
      default: return;
    }
    e.preventDefault();
    commit(() => {
      if (ds) {
        const w = clamp(it.w * ds, 0.03, 1), h = w * it.h / it.w;
        if (it.x + w <= 1 && it.y + h <= 1) { it.w = w; it.h = h; }
      }
      it.x = clamp(it.x + dx, 0, 1 - it.w);
      it.y = clamp(it.y + dy, 0, 1 - it.h);
    });
  });

  document.addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.target.closest('input, textarea')) return;
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) { e.preventDefault(); undo(); }
    else if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); redo(); }
  });

  // Drag files in, or drag saved signatures onto pages
  let dragT;
  window.addEventListener('dragover', e => {
    const types = [...(e.dataTransfer?.types || [])];
    const files = types.includes('Files');
    if (!files && !types.includes('application/x-sig')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    if (files) {
      document.body.classList.add('dragging');
      clearTimeout(dragT);
      dragT = setTimeout(() => document.body.classList.remove('dragging'), 200);
    }
  });
  window.addEventListener('drop', e => {
    e.preventDefault();
    document.body.classList.remove('dragging');
    const sid = e.dataTransfer.getData('application/x-sig');
    if (sid) {
      const pg = e.target.closest?.('.page');
      const s = S.sigs.find(x => x.id === sid);
      if (!pg || !s) return;
      const r = pg.getBoundingClientRect();
      placeSig(s, +pg.dataset.i, { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height });
      return;
    }
    const f = e.dataTransfer.files;
    if (!f || !f.length) return;
    if (e.target.closest?.('#p-photo')) loadPhoto(f[0]);
    else openFiles(f);
  });

  /* ---------- Export ---------- */
  function toJpeg(img) {
    const s = Math.min(1, 3000 / Math.max(img.naturalWidth, img.naturalHeight));
    const cv = document.createElement('canvas');
    cv.width = Math.round(img.naturalWidth * s);
    cv.height = Math.round(img.naturalHeight * s);
    const c = cv.getContext('2d');
    c.fillStyle = '#fff';
    c.fillRect(0, 0, cv.width, cv.height);
    c.drawImage(img, 0, 0, cv.width, cv.height);
    return cv.toDataURL('image/jpeg', 0.92);
  }

  // Map an item (fractions of the page as displayed) into PDF user space,
  // honouring the page's crop box and /Rotate.
  function pdfPlacement(page, it, degrees) {
    const b = page.getCropBox();
    const rot = ((page.getRotation().angle % 360) + 360) % 360;
    const W = b.width, H = b.height, x0 = b.x, y0 = b.y;
    const u = it.x, v = it.y + it.h;
    let x, y, w, h;
    if (rot === 90) { x = x0 + v * W; y = y0 + u * H; w = it.w * H; h = it.h * W; }
    else if (rot === 180) { x = x0 + (1 - u) * W; y = y0 + v * H; w = it.w * W; h = it.h * H; }
    else if (rot === 270) { x = x0 + (1 - v) * W; y = y0 + (1 - u) * H; w = it.w * H; h = it.h * W; }
    else { x = x0 + u * W; y = y0 + (1 - v) * H; w = it.w * W; h = it.h * H; }
    return { x, y, width: w, height: h, rotate: degrees(rot) };
  }

  $('#dl').onclick = async () => {
    if (!S.items.length) { toast('Place your signature on the document first.'); return; }
    const btn = $('#dl');
    busy(btn, true);
    try {
      await need(LIB.pdflib);
      const { PDFDocument, degrees } = window.PDFLib;
      let out;
      if (S.doc.kind === 'pdf') {
        out = await PDFDocument.load(S.doc.bytes, { ignoreEncryption: true });
      } else {
        out = await PDFDocument.create();
        for (const p of S.doc.pages) {
          const jpg = await out.embedJpg(toJpeg(p.img));
          out.addPage([p.w, p.h]).drawImage(jpg, { x: 0, y: 0, width: p.w, height: p.h });
        }
      }
      const cache = new Map();
      for (const it of S.items) {
        const page = out.getPage(it.page);
        let im = cache.get(it.url);
        if (!im) { im = await out.embedPng(it.url); cache.set(it.url, im); }
        page.drawImage(im, S.doc.kind === 'pdf'
          ? pdfPlacement(page, it, degrees)
          : { x: it.x * page.getWidth(), y: (1 - it.y - it.h) * page.getHeight(), width: it.w * page.getWidth(), height: it.h * page.getHeight() });
      }
      const bytes = await out.save();
      saveFile(`${S.doc.file}-signed.pdf`, new Blob([bytes], { type: 'application/pdf' }));
      toast('Signed PDF downloaded.');
    } catch (err) {
      console.error(err);
      toast(err.lib ? "Couldn't load the PDF tools. Check your connection, then try again."
        : "Couldn't create the PDF. If it's password-protected, remove the password and try again.", true);
    } finally {
      busy(btn, false);
    }
  };

  $('#png').onclick = async () => {
    const i = curPage(), p = S.doc.pages[i];
    if (!p.img) return;
    const btn = $('#png');
    busy(btn, true);
    try {
      const im = p.img, s = Math.min(1, 4000 / Math.max(im.naturalWidth, im.naturalHeight));
      const cv = document.createElement('canvas');
      cv.width = Math.round(im.naturalWidth * s);
      cv.height = Math.round(im.naturalHeight * s);
      const c = cv.getContext('2d');
      c.drawImage(im, 0, 0, cv.width, cv.height);
      for (const it of S.items.filter(o => o.page === i)) {
        const si = await loadImg(it.url);
        c.drawImage(si, it.x * cv.width, it.y * cv.height, it.w * cv.width, it.h * cv.height);
      }
      const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
      saveFile(`${S.doc.file}${S.doc.pages.length > 1 ? '-page-' + (i + 1) : ''}-signed.png`, blob);
      toast(`Page ${i + 1} downloaded as PNG.`);
    } catch (err) {
      console.error(err);
      toast("Couldn't create the PNG. Try Download signed PDF instead.", true);
    } finally {
      busy(btn, false);
    }
  };

  /* ---------- Sample content (shown on first load) ---------- */
  function samplePhoto() {
    const w = 1200, h = 640, c = sctx;
    src.width = w;
    src.height = h;
    const g = c.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, '#f5f2eb');
    g.addColorStop(1, '#cdc8be');
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
    const sh = c.createRadialGradient(w * 0.98, h * 1.05, 10, w * 0.98, h * 1.05, w * 0.6);
    sh.addColorStop(0, 'rgba(55,50,45,.4)');
    sh.addColorStop(1, 'rgba(55,50,45,0)');
    c.fillStyle = sh;
    c.fillRect(0, 0, w, h);
    c.strokeStyle = 'rgba(110,130,175,.6)';
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(70, 500);
    c.lineTo(w - 70, 500);
    c.stroke();
    c.fillStyle = 'rgba(70,70,70,.85)';
    c.font = '500 26px Inter, sans-serif';
    c.fillText('Signature', 70, 540);
    c.save();
    c.translate(150, 395);
    c.rotate(-0.05);
    c.fillStyle = 'rgba(26,30,58,.93)';
    c.shadowColor = 'rgba(26,30,58,.5)';
    c.shadowBlur = 1.5;
    c.font = '190px "Mrs Saint Delafield", cursive';
    c.fillText('Alex Rivera', 0, 0);
    c.restore();
    const id = c.getImageData(0, 0, w, h), d = id.data;
    for (let i = 0; i < d.length; i += 4) {
      const nz = (Math.random() - 0.5) * 14;
      d[i] += nz; d[i + 1] += nz; d[i + 2] += nz;
    }
    c.putImageData(id, 0, 0);
    c.fillStyle = 'rgba(60,60,60,.55)';
    for (let k = 0; k < 45; k++) {
      c.beginPath();
      c.arc(Math.random() * w, Math.random() * h, Math.random() * 1.6 + 0.5, 0, Math.PI * 2);
      c.fill();
    }
    crop = { x: 80, y: 110, w: 1040, h: 375 };
    showCrop();
  }

  function sampleDoc() {
    const k = 2, W = 612 * k, H = 792 * k, M = 72 * k;
    const cv = document.createElement('canvas');
    cv.width = W;
    cv.height = H;
    const c = cv.getContext('2d');
    c.fillStyle = '#fff';
    c.fillRect(0, 0, W, H);
    let y = M;
    c.fillStyle = '#111';
    c.font = `700 ${24 * k}px "Space Grotesk", sans-serif`;
    c.fillText('Freelance design agreement', M, y + 20 * k);
    y += 40 * k;
    c.fillStyle = '#555';
    c.font = `${10 * k}px Inter, sans-serif`;
    c.fillText(`Agreement no. 2026-118 · Prepared ${today()}`, M, y);
    y += 30 * k;
    const wrap = (text, size, lh, color, weight = 400) => {
      c.font = `${weight} ${size * k}px Inter, sans-serif`;
      c.fillStyle = color;
      let line = '';
      for (const word of text.split(' ')) {
        const test = line ? line + ' ' + word : word;
        if (c.measureText(test).width > W - 2 * M && line) {
          c.fillText(line, M, y);
          y += lh * k;
          line = word;
        } else {
          line = test;
        }
      }
      c.fillText(line, M, y);
      y += lh * k;
    };
    const section = (head, body) => {
      if (head) { y += 8 * k; wrap(head, 11, 18, '#111', 600); }
      wrap(body, 10.5, 16, '#333');
    };
    section(null, 'This agreement is between Northwind Studio (the client) and Alex Rivera (the designer) for the design work described below.');
    section('1. Scope of work', 'The designer will deliver a brand identity: logo, colour palette, type system and a 12-page brand guide, with up to three rounds of revisions.');
    section('2. Timeline', 'First concepts by 8 January 2027 and final files by 5 February 2027. Late feedback moves these dates by the same number of days.');
    section('3. Fees and payment', 'A fixed fee of $4,800: 40% on signing and 60% on delivery of the final files. Invoices are due within 14 days.');
    section('4. Ownership', 'On full payment the client owns the final artwork. The designer may show the work in a portfolio after the public launch.');
    section('5. Ending the agreement', 'Either party may end this agreement with 10 days written notice. The client pays for the work completed up to that date.');

    const by = H - M - 150 * k, gap = 40 * k, colW = (W - 2 * M - gap) / 2;
    c.fillStyle = '#111';
    c.font = `600 ${11 * k}px Inter, sans-serif`;
    c.fillText('Signatures', M, by);
    const cols = [[M, 'Client', 'Northwind Studio'], [M + colW + gap, 'Designer', 'Alex Rivera']];
    const sigY = by + 72 * k, dateY = by + 122 * k;
    for (const [x, role, who] of cols) {
      c.fillStyle = '#555';
      c.font = `${10 * k}px Inter, sans-serif`;
      c.fillText(`${role}: ${who}`, x, by + 22 * k);
      c.strokeStyle = '#111';
      c.lineWidth = 1.2 * k;
      for (const ly of [sigY, dateY]) {
        c.beginPath();
        c.moveTo(x, ly);
        c.lineTo(x + colW, ly);
        c.stroke();
      }
      c.fillStyle = '#666';
      c.font = `${9 * k}px Inter, sans-serif`;
      c.fillText('Signature', x, sigY + 14 * k);
      c.fillText('Date', x, dateY + 14 * k);
    }
    return { url: cv.toDataURL('image/png'), sigX: (M + colW + gap) / W, sigY: sigY / H, dateY: dateY / H };
  }

  async function boot() {
    loadKept();
    renderFonts();
    renderTray();
    setResult(null);
    resMsg.textContent = 'Preparing the sample…';
    await fontsReady([
      '190px "Mrs Saint Delafield"', '40px "Herr Von Muellerhoff"', '40px "Homemade Apple"',
      '400 16px Inter', '500 16px Inter', '600 16px Inter', '700 24px "Space Grotesk"'
    ]);
    renderFonts();

    samplePhoto();
    setResult(extract());
    const sig = storeResult();

    const sd = sampleDoc();
    const img = await loadImg(sd.url);
    setDoc({ kind: 'sample', name: 'Sample agreement', file: 'sample-agreement', pages: [{ img, w: 612, h: 792 }] });

    if (sig) {
      sig.sample = true;
      const it = makeItem(sig, 0, { x: 0.5, y: 0.5 });
      it.x = sd.sigX + 0.012;
      it.y = sd.sigY - it.h * 0.82;
      const ds = stamp(today());
      const dt = makeItem(ds, 0, { x: 0.5, y: 0.5 });
      dt.x = sd.sigX + 0.008;
      dt.y = sd.dateY - dt.h * 1.05;
      S.items.push(it, dt);
      renderItems();
      // Show the signed area of the sample (only matters where the document pane scrolls on its own).
      const el = pagesEl.querySelector('.item');
      if (el) {
        const r = el.getBoundingClientRect(), d = docEl.getBoundingClientRect();
        docEl.scrollTop += r.top - d.top - d.height * 0.5;
      }
    }
    setTimeout(() => need(LIB.pdflib).catch(() => null), 1500);
  }

  boot().catch(err => {
    console.error(err);
    toast('Something went wrong while loading. Reload the page to try again.', true);
  });
}
