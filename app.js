'use strict';
{
  /* ---------- Basics ---------- */
  const $ = s => document.querySelector(s);
  const LIB = {
    pdfjs: 'vendor/pdf-3.11.174.min.js',
    worker: 'vendor/pdf.worker-3.11.174.min.js',
    pdflib: 'vendor/pdf-lib-1.17.1.min.js',
    zip: 'vendor/jszip-3.10.1.min.js',
    qr: 'vendor/qrcode-2.0.4.min.js',
    peer: 'vendor/peerjs-1.5.5.min.js'
  };
  const X_ICON = '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';
  const TURN_ICON = '<svg class="ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 6.3"/><path d="M20 4v7h-7"/></svg>';
  const FONTS = [
    { f: 'Mrs Saint Delafield', s: 1.3 },
    { f: 'Herr Von Muellerhoff', s: 1.25 },
    { f: 'Homemade Apple', s: 0.7 }
  ];
  const S = { mode: 'photo', font: 0, result: null, sigs: [], items: [], sel: null, undo: [], redo: [], doc: null, spot: null, tool: null };

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  let counter = 0;
  const uid = () => 'k' + (++counter).toString(36) + Math.random().toString(36).slice(2, 7);
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const loadImg = url => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
  const fontsReady = list => Promise.race([Promise.all(list.map(f => document.fonts.load(f).catch(() => null))), wait(3000)]);
  const today = (style = 'long') => new Intl.DateTimeFormat(undefined, { dateStyle: style }).format(new Date());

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
    toastT = setTimeout(() => toastEl.classList.remove('on'), bad ? 8000 : Math.max(3200, msg.length * 65));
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
  const tilt = $('#tilt');
  const setTilt = v => { tilt.value = v; $('#tiltV').textContent = (+tilt.value > 0 ? '+' : '') + tilt.value + '°'; };
  let crop = null;

  // True for light writing on a dark background: nearly everything is dark, and the few outliers are much brighter.
  function lightOnDark(L) {
    const H = new Uint32Array(256);
    for (const v of L) H[Math.min(255, Math.round(v))]++;
    const at = q => { let s = 0, i = 0; while (i < 255 && (s += H[i]) < q * L.length) i++; return i; };
    const lo = at(0.005), mid = at(0.5), most = at(0.8), hi = at(0.995);
    return mid < 110 && hi - mid > 60 && hi - mid > 2 * (mid - lo) && most - mid < 0.4 * (hi - mid);
  }
  // Put paper behind see-through images, which would otherwise read as solid black. White, unless the ink itself is light.
  function addPaper() {
    const { width: w, height: h } = src, d = sctx.getImageData(0, 0, w, h).data;
    let clear = 0, seen = 0, dark = 0;
    for (let j = 0; j < d.length; j += 4) {
      if (d[j + 3] < 250) clear++;
      if (d[j + 3] < 128) continue;
      seen++;
      if (0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2] < 160) dark++;
    }
    if (!clear) return;
    sctx.globalCompositeOperation = 'destination-over';
    sctx.fillStyle = seen && seen < w * h / 2 && dark < seen * 0.01 ? '#000' : '#fff';
    sctx.fillRect(0, 0, w, h);
    sctx.globalCompositeOperation = 'source-over';
  }

  function extract() {
    const c = crop || { x: 0, y: 0, w: src.width, h: src.height };
    const w = Math.round(c.w), h = Math.round(c.h);
    if (w < 4 || h < 4) return null;
    const img = sctx.getImageData(Math.round(c.x), Math.round(c.y), w, h);
    const d = img.data, n = w * h;

    // Luminance
    const L = new Float32Array(n);
    for (let i = 0, j = 0; i < n; i++, j += 4) L[i] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
    if (lightOnDark(L)) for (let i = 0; i < n; i++) L[i] = 255 - L[i];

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
    const cut = trim(out), deg = +tilt.value;
    return cut && deg ? trim(tilted(cut, deg), 0) : cut;
  }
  function tilted(cv, deg) {
    const a = deg * Math.PI / 180, c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
    const o = document.createElement('canvas'), x = o.getContext('2d');
    o.width = Math.ceil(cv.width * c + cv.height * s);
    o.height = Math.ceil(cv.width * s + cv.height * c);
    x.imageSmoothingQuality = 'high';
    x.translate(o.width / 2, o.height / 2);
    x.rotate(a);
    x.drawImage(cv, -cv.width / 2, -cv.height / 2);
    return o;
  }
  // The slope of the writing, in degrees clockwise from level. Starts from the ink's main axis, then picks the nearby
  // angle where the ink stacks up most tightly into rows, which is where the writing sits level.
  function inkAngle(cv) {
    const w = cv.width, h = cv.height, d = cv.getContext('2d').getImageData(0, 0, w, h).data;
    const step = Math.max(1, Math.round(Math.sqrt(w * h / 250000))), P = [];
    let sx = 0, sy = 0, xx = 0, yy = 0, xy = 0;
    for (let y = 0; y < h; y += step) for (let x = 0; x < w; x += step) {
      if (d[(y * w + x) * 4 + 3] < 60) continue;
      P.push(x, y);
      sx += x; sy += y; xx += x * x; yy += y * y; xy += x * y;
    }
    const n = P.length / 2;
    if (!n) return 0;
    const mx = sx / n, my = sy / n, axis = Math.atan2(2 * (xy / n - mx * my), xx / n - mx * mx - (yy / n - my * my)) / 2 * 180 / Math.PI;
    const row = Math.max(2, Math.hypot(w, h) / 160), mid = Math.ceil(Math.hypot(w, h) / row) + 2;
    let best = axis, top = -1;
    for (let a = axis - 15; a <= axis + 15; a++) {
      const s = Math.sin(a * Math.PI / 180), c = Math.cos(a * Math.PI / 180), rows = new Float64Array(mid * 2 + 1);
      for (let i = 0; i < P.length; i += 2) rows[mid + Math.round((P[i + 1] * c - P[i] * s) / row)]++;
      let sum = 0;
      for (const v of rows) sum += v * v;
      if (sum > top) { top = sum; best = a; }
    }
    return best;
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
  tilt.addEventListener('input', () => { setTilt(tilt.value); refresh(); });
  $('#straighten').onclick = () => {
    if (!src.width) return;
    setTilt(0);
    const cv = extract();
    if (!cv) { toast('No ink found to straighten.'); return; }
    const a = Math.round(inkAngle(cv));
    if (Math.abs(a) > 45) toast('This photo looks sideways. Press “Turn” first.');
    else { setTilt(-a); toast(a ? 'Straightened. Fine-tune it with the Tilt slider.' : 'It’s already level.'); }
    refresh();
  };
  $('#turnPhoto').onclick = () => {
    if (!src.width) return;
    const old = document.createElement('canvas');
    old.width = src.width;
    old.height = src.height;
    old.getContext('2d').drawImage(src, 0, 0);
    src.width = old.height;
    src.height = old.width;
    sctx.translate(src.width, 0);
    sctx.rotate(Math.PI / 2);
    sctx.drawImage(old, 0, 0);
    sctx.setTransform(1, 0, 0, 1, 0, 0);
    if (crop) crop = { x: old.height - crop.y - crop.h, y: crop.x, w: crop.h, h: crop.w };
    showCrop();
    refresh();
  };
  $('#pickPhoto').onclick = () => $('#photoFile').click();
  $('#photoFile').onchange = e => { if (e.target.files[0]) loadPhoto(e.target.files[0]); e.target.value = ''; };

  async function loadPhoto(file) {
    if (!file.type.startsWith('image/')) { toast('Choose a photo (JPG, PNG or WebP) of your signature.', true); return false; }
    const url = URL.createObjectURL(file);
    try {
      const im = await loadImg(url);
      const s = Math.min(1, 1600 / Math.max(im.naturalWidth, im.naturalHeight));
      src.width = Math.round(im.naturalWidth * s);
      src.height = Math.round(im.naturalHeight * s);
      sctx.drawImage(im, 0, 0, src.width, src.height);
      addPaper();
      crop = null;
      showCrop();
      setTilt(0);
      $('#photoHint').textContent = 'Drag across the photo to crop to your signature. Adjust the sliders until the preview is clean.';
      if (S.mode !== 'photo') setMode('photo');
      else refresh();
      return true;
    } catch {
      toast("That photo couldn't be opened. Try a JPG or PNG.", true);
      return false;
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

  const paint = (ctx, color, base) => window.SigInk.paint(ctx, strokes, color, base);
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
    type: 'Type your name above.',
    phone: 'What you send from your phone shows up here.'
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
      else if (S.mode === 'type') {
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
    if (m === 'phone') startPhone();
    refresh();
  }
  tabs.forEach(t => {
    t.onclick = () => setMode(t.dataset.m);
    t.onkeydown = e => {
      const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
      if (!d) return;
      e.preventDefault();
      const shown = tabs.filter(o => o.offsetParent); // the Phone tab is hidden on phones
      setMode(shown[(shown.indexOf(t) + d + shown.length) % shown.length].dataset.m, true);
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
  const scrollEl = $('#scroll');
  const rail = $('#rail');
  const barEl = $('#bar');
  const narrow = matchMedia('(max-width: 900px)');
  const calm = matchMedia('(prefers-reduced-motion: reduce)');
  const glide = () => (calm.matches ? 'auto' : 'smooth');
  let pageObs, thumbObs;
  new ResizeObserver(() => document.documentElement.style.setProperty('--barh', barEl.offsetHeight + 'px')).observe(barEl);

  // Draw pages and thumbnails only when they come near the visible area.
  function observe() {
    pageObs?.disconnect();
    thumbObs?.disconnect();
    const d = S.doc;
    pageObs = new IntersectionObserver(list => {
      for (const en of list) {
        const p = d.pages[+en.target.dataset.i];
        p.near = en.isIntersecting;
        if (p.near) renderPage(p);
      }
    }, { root: narrow.matches ? null : scrollEl, rootMargin: '600px 0px' });
    thumbObs = new IntersectionObserver(list => {
      for (const en of list) {
        if (!en.isIntersecting) continue;
        thumbObs.unobserve(en.target);
        const p = d.pages[+en.target.dataset.i];
        if (!p.thumbed) { p.thumbed = true; renderThumb(p); }
      }
    }, { root: rail, rootMargin: '200px' });
    for (const p of d.pages) {
      if (!p.img) pageObs.observe(p.el); // images are already decoded and draw at once
      if (p.th) thumbObs.observe(p.th);
    }
  }
  narrow.addEventListener('change', () => { if (S.doc) observe(); });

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
    S.spot = null;
    d.values = new Map(); // answers in the PDF's own form fields
    d.dirty = new Set();
    arm(null);
    $('#docName').textContent = d.name;
    $('#png').hidden = d.kind === 'pdf';
    $('#lockRow').hidden = true;
    $('#lock').checked = false;
    buildPages();
    scrollEl.scrollTop = 0;
    if (d.kind === 'pdf') scanDoc(d).catch(err => { if (S.doc === d) { console.error(err); d.scanning = false; sync(); } });
  }

  function buildPages() {
    pagesEl.textContent = '';
    rail.textContent = '';
    const np = S.doc.pages.length;
    rail.hidden = np < 2;
    S.doc.pages.forEach((p, i) => {
      const fig = document.createElement('figure');
      fig.className = 'pg';
      const page = document.createElement('div');
      page.className = 'page';
      page.dataset.i = i;
      page.style.aspectRatio = `${p.w} / ${p.h}`;
      page.style.setProperty('--pw', p.w);
      const layers = ['fields', 'spots', 'layer'].map(c => { const l = document.createElement('div'); l.className = 'lay ' + c; return l; });
      page.append(...layers);
      const cap = document.createElement('figcaption');
      cap.textContent = `Page ${i + 1} of ${np}`;
      fig.append(page, cap);
      pagesEl.append(fig);
      p.i = i;
      p.el = page;
      [p.fieldLayer, p.spotLayer, p.layer] = layers;
      p.done = false;
      p.spots = p.spots || [];
      if (np > 1) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'th';
        b.dataset.i = i;
        b.innerHTML = `<span class="tp" style="aspect-ratio:${p.w} / ${p.h}"></span><span class="tn"><span>${i + 1}</span><span class="bdg"></span></span>`;
        rail.append(b);
        p.th = b;
      }
      buildSpots(p);
      if (p.img) renderPage(p);
    });
    observe();
    renderItems();
  }

  async function renderPage(p) {
    if (p.done) return;
    p.done = true;
    if (p.img) {
      const im = p.img.cloneNode();
      im.className = 'sheet';
      im.alt = `Page ${p.i + 1}`;
      im.draggable = false;
      p.el.prepend(im);
      return;
    }
    const d = S.doc;
    try {
      const target = Math.min(2400, (p.el.clientWidth || 800) * Math.min(2, window.devicePixelRatio || 1) * 1.25);
      const vp = p.proxy.getViewport({ scale: target / p.w });
      const cv = document.createElement('canvas');
      cv.className = 'sheet';
      cv.width = Math.ceil(vp.width);
      cv.height = Math.ceil(vp.height);
      cv.setAttribute('role', 'img');
      cv.setAttribute('aria-label', `Page ${p.i + 1}`);
      p.el.prepend(cv);
      await p.proxy.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
      p.cv = cv;
      if (S.doc === d) dropFar();
    } catch (err) {
      if (S.doc !== d) return; // another document was opened meanwhile
      console.error(err);
      toast(`Page ${p.i + 1} couldn't be drawn, but you can still sign it.`, true);
    }
  }
  // Long documents: free the drawings of pages far from view. They are drawn again when they come back.
  function dropFar() {
    const live = S.doc.pages.filter(p => p.cv), extra = live.length - 12;
    if (extra <= 0) return;
    const c = curPage();
    live.filter(p => !p.near).sort((a, b) => Math.abs(b.i - c) - Math.abs(a.i - c)).slice(0, extra).forEach(p => {
      p.cv.remove();
      p.cv.width = p.cv.height = 0;
      p.cv = null;
      p.done = false;
    });
  }

  async function renderThumb(p) {
    const box = p.th.querySelector('.tp'), d = S.doc;
    if (p.img) {
      const im = p.img.cloneNode();
      im.alt = '';
      im.draggable = false;
      box.append(im);
      return;
    }
    try {
      const vp = p.proxy.getViewport({ scale: 190 / p.w });
      const cv = document.createElement('canvas');
      cv.width = Math.ceil(vp.width);
      cv.height = Math.ceil(vp.height);
      await p.proxy.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise;
      if (S.doc === d) box.append(cv);
    } catch (err) {
      if (S.doc === d) console.error(err);
    }
  }
  rail.addEventListener('click', e => {
    const b = e.target.closest('.th');
    if (b) S.doc.pages[+b.dataset.i].el.parentElement.scrollIntoView({ block: 'start', behavior: glide() });
  });
  let scrollQ = 0;
  function onScroll() {
    if (scrollQ) return;
    scrollQ = requestAnimationFrame(() => { scrollQ = 0; markCurrent(); });
  }
  scrollEl.addEventListener('scroll', onScroll, { passive: true });
  window.addEventListener('scroll', onScroll, { passive: true });
  function markCurrent() {
    if (!S.doc || rail.hidden) return;
    const c = curPage(), b = S.doc.pages[c].th;
    if (b.hasAttribute('aria-current')) return;
    for (const p of S.doc.pages) if (p.i !== c) p.th.removeAttribute('aria-current');
    b.setAttribute('aria-current', 'true');
    // Keep the current thumbnail in view without moving the document itself.
    const r = rail.getBoundingClientRect(), t = b.getBoundingClientRect();
    if (t.top < r.top) rail.scrollTop += t.top - r.top - 12;
    else if (t.bottom > r.bottom) rail.scrollTop += t.bottom - r.bottom + 12;
    if (t.left < r.left) rail.scrollLeft += t.left - r.left - 12;
    else if (t.right > r.right) rail.scrollLeft += t.right - r.right + 12;
  }

  $('#openDoc').onclick = () => $('#docFile').click();
  $('#docFile').onchange = e => { openFiles(e.target.files); e.target.value = ''; };

  const isPdf = f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
  const baseName = n => n.replace(/\.[^.]+$/, '');

  async function readImages(files) {
    const pages = [];
    for (const f of files) {
      const url = URL.createObjectURL(f);
      try {
        const img = await loadImg(url);
        pages.push({ img, url, w: 612, h: 612 * img.naturalHeight / img.naturalWidth });
      } catch {
        URL.revokeObjectURL(url);
      }
    }
    return pages;
  }

  async function openFiles(list) {
    const files = [...list];
    if (!files.length) return;
    const pdf = files.find(isPdf);
    const btn = $('#openDoc');
    busy(btn, true);
    let doc = null;
    try {
      if (pdf) {
        await need(LIB.pdfjs);
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = LIB.worker;
        const bytes = await pdf.arrayBuffer();
        doc = await window.pdfjsLib.getDocument({ data: new Uint8Array(bytes.slice(0)) }).promise;
        const { info } = await doc.getMetadata().catch(() => ({}));
        if (info?.EncryptFilterName) throw Object.assign(new Error('Encrypted'), { locked: true });
        const pages = [];
        for (let i = 1; i <= doc.numPages; i++) {
          const pg = await doc.getPage(i);
          const vp = pg.getViewport({ scale: 1 });
          pages.push({ proxy: pg, w: vp.width, h: vp.height });
        }
        setDoc({ kind: 'pdf', name: pdf.name, file: baseName(pdf.name), bytes, pdf: doc, pages, scanning: true });
        doc = null;
        const rest = files.filter(f => f !== pdf);
        const n = rest.length ? addBatch(rest) : 0;
        if (n) toast(`Opened ${pdf.name}. Sign it, then press “Several files” to sign the other ${n} the same way.`);
        else if (new TextDecoder('latin1').decode(bytes).includes('/ByteRange')) {
          toast('This PDF already has a digital signature. Adding anything to it will make that signature show as invalid.', true);
        }
      } else {
        const imgs = files.filter(f => f.type.startsWith('image/'));
        if (!imgs.length) throw Object.assign(new Error('Unsupported type'), { badType: true });
        const pages = await readImages(imgs);
        if (!pages.length) throw Object.assign(new Error('Image failed'), { badImg: true });
        setDoc({ kind: 'images', name: imgs.length > 1 ? `${imgs[0].name} + ${imgs.length - 1} more` : imgs[0].name, file: baseName(imgs[0].name), pages });
      }
    } catch (err) {
      if (doc) doc.destroy();
      const locked = err.locked || err.name === 'PasswordException';
      if (!locked && !err.badType) console.error(err);
      toast(err.lib ? "Couldn't load the PDF reader. Check your connection, then try again."
        : locked ? "This PDF is locked, so a signature can't be saved into it. Print it to a new PDF or ask for an unlocked copy, then open that."
        : err.badType ? 'Open a PDF, JPG, PNG or WebP file.'
        : err.badImg ? "That image couldn't be opened. Try a JPG or PNG."
        : "That PDF couldn't be opened. It may be damaged.", true);
    } finally {
      busy(btn, false);
    }
  }

  /* ---------- Fillable fields and places to sign ---------- */
  async function scanDoc(d) {
    const lib = window.pdfjsLib, taken = [];
    let text = false;
    for (const p of d.pages) {
      const annots = await p.proxy.getAnnotations();
      if (S.doc !== d) return;
      taken[p.i] = buildFields(d, p, annots);
    }
    d.fields = d.values.size;
    $('#lockRow').hidden = !d.fields;
    sync();
    for (const p of d.pages) {
      try {
        const { spots, any } = await window.SignSpots.find(p.proxy, lib, taken[p.i]);
        if (S.doc !== d) return;
        text = text || any;
        if (spots.length) {
          p.spots.push(...spots);
          p.spots.sort((a, b) => a.line - b.line || a.x - b.x);
          buildSpots(p);
          sync();
        }
      } catch (err) {
        if (S.doc !== d) return;
        console.error(err); // this page simply gets no suggestions
      }
      await wait(0);
      if (S.doc !== d) return;
    }
    d.scanning = false;
    d.scan = !text;
    sync();
  }

  const putAt = (el, p, r) => {
    el.style.left = r.x / p.w * 100 + '%';
    el.style.top = r.y / p.h * 100 + '%';
    el.style.width = r.w / p.w * 100 + '%';
    el.style.height = r.h / p.h * 100 + '%';
  };

  // Text size for an answer, in points: the PDF's own size where it is sensible. 0 in a PDF means "choose for me".
  const answerSize = (own, h, multi) => Math.max(4, Math.min(own || (multi ? 11 : 12), multi ? 14 : 99, h * (own ? 0.9 : 0.68)));

  // Real inputs over the PDF's own form fields. Returns the areas they cover.
  function buildFields(d, p, annots) {
    const vp = p.proxy.getViewport({ scale: 1 }), rects = [];
    const change = (name, v, from) => {
      d.values.set(name, v);
      d.dirty.add(name);
      for (const el of pagesEl.querySelectorAll('.ff')) if (el !== from && el.dataset.name === name) el.load(v);
    };
    for (const a of annots) {
      if (a.subtype !== 'Widget' || a.hidden) continue;
      const q = vp.convertToViewportRectangle(a.rect);
      const r = { x: Math.min(q[0], q[2]), y: Math.min(q[1], q[3]), w: Math.abs(q[2] - q[0]), h: Math.abs(q[3] - q[1]) };
      if (r.w < 3 || r.h < 3) continue;
      rects.push(r);
      const name = a.fieldName;
      if (a.fieldType === 'Sig') {
        p.spots.push({ kind: /initial/i.test(name || '') ? 'initial' : 'sign', ...r, line: r.y + r.h, box: true });
        continue;
      }
      if (a.readOnly || a.pushButton || !name) continue;
      let el;
      if (a.fieldType === 'Tx') {
        el = document.createElement(a.multiLine ? 'textarea' : 'input');
        if (!a.multiLine) el.type = 'text';
        if (a.maxLen) el.maxLength = a.maxLen;
        el.autocomplete = 'off';
        el.spellcheck = false;
        el.style.setProperty('--fs', answerSize(a.defaultAppearanceData?.fontSize, r.h, a.multiLine));
        if (!d.values.has(name)) d.values.set(name, typeof a.fieldValue === 'string' ? a.fieldValue : '');
        el.load = v => { el.value = v; };
        el.oninput = () => change(name, el.value, el);
      } else if (a.fieldType === 'Btn' && (a.checkBox || (a.radioButton && a.buttonValue != null))) {
        const on = a.checkBox ? a.exportValue ?? 'Yes' : a.buttonValue;
        el = document.createElement('input');
        el.type = a.checkBox ? 'checkbox' : 'radio';
        if (a.radioButton) el.name = 'ff-' + name;
        if (a.fieldValue === on) d.values.set(name, on);
        else if (!d.values.has(name)) d.values.set(name, 'Off');
        el.load = v => { el.checked = v === on; };
        el.onchange = () => change(name, el.checked ? on : 'Off', el);
      } else if (a.fieldType === 'Ch') {
        el = document.createElement('select');
        el.multiple = !!a.multiSelect;
        const opts = a.options || [];
        const cur = [].concat(a.fieldValue ?? []).map(v => opts.find(o => o.exportValue === v || o.displayValue === v)?.displayValue ?? v).filter(Boolean);
        if (!el.multiple && opts.every(o => o.displayValue)) el.append(new Option('', ''));
        for (const v of new Set([...opts.map(o => o.displayValue), ...cur])) el.append(new Option(v, v));
        el.style.setProperty('--fs', answerSize(a.defaultAppearanceData?.fontSize, r.h, false));
        if (!d.values.has(name)) d.values.set(name, cur);
        el.load = v => { for (const o of el.options) o.selected = v.length ? v.includes(o.value) : o.value === ''; };
        el.onchange = () => change(name, [...el.selectedOptions].map(o => o.value).filter(Boolean), el);
      } else continue;
      el.dataset.name = name;
      el.classList.add('ff');
      el.setAttribute('aria-label', a.alternativeText || name);
      putAt(el, p, r);
      p.fieldLayer.append(el);
    }
    for (const el of p.fieldLayer.children) el.load(d.values.get(el.dataset.name));
    buildSpots(p);
    return rects;
  }

  const SPOT = { sign: ['Sign here', 'Sign here'], initial: ['Initial', 'Initial here'], date: ['Date', 'Add date'] };
  function buildSpots(p) {
    p.spotLayer.textContent = '';
    for (const s of p.spots) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'spot';
      b.textContent = SPOT[s.kind][0];
      b.setAttribute('aria-label', `${SPOT[s.kind][1]}, page ${p.i + 1}`);
      putAt(b, p, s);
      b.onclick = () => fillSpot(p, s);
      s.el = b;
      p.spotLayer.append(b);
    }
  }

  function fillSpot(p, s) {
    let src, w, h;
    if (s.kind === 'date') {
      for (const style of ['long', 'medium', 'short']) {
        src = stamp(today(style));
        if (src.pt <= s.w - 4) break;
      }
      w = Math.min(src.pt, s.w);
      h = w * src.h / src.w;
    } else {
      src = storeResult() || S.sigs[0];
      if (!src) { toast('Make your signature first, then press “Sign here” again.'); return; }
      const max = s.box ? s.h * 0.96 : s.h * 1.3;
      w = Math.min(s.w * 0.92, 180);
      h = w * src.h / src.w;
      if (h > max) { w *= max / h; h = max; }
    }
    const x = s.box ? s.x + (s.w - w) / 2 : s.x + Math.min(5, s.w - w);
    const y = s.box ? s.y + (s.h - h) / 2 : s.line - h * (s.kind === 'date' ? 1.02 : 0.84);
    const it = fit({ id: uid(), page: p.i, url: src.url, stamp: !!src.stamp, r: 0, x: x / p.w, y: y / p.h, w: w / p.w, h: h / p.h });
    commit(() => S.items.push(it));
    select(it.id);
    itemEl(it.id)?.focus({ preventScroll: true });
  }

  const allSpots = () => S.doc.pages.flatMap(p => p.spots);
  $('#next').onclick = () => {
    const all = allSpots(), from = all.indexOf(S.spot);
    const s = all.find((o, i) => i > from && !o.done) || all.find(o => !o.done);
    if (!s) return;
    S.spot = s;
    s.el.scrollIntoView({ block: 'center', behavior: glide() });
    s.el.focus({ preventScroll: true });
  };

  // Everything that depends on what is placed: open spots, thumbnails, undo buttons, the selection bar.
  function sync() {
    const d = S.doc;
    for (const p of d.pages) {
      const mine = S.items.filter(o => o.page === p.i);
      for (const s of p.spots) {
        s.done = mine.some(it => {
          const e = half(it), hw = e.x * p.w, hh = e.y * p.h, cx = (it.x + it.w / 2) * p.w, cy = (it.y + it.h / 2) * p.h;
          const ox = Math.min(cx + hw, s.x + s.w) - Math.max(cx - hw, s.x), oy = Math.min(cy + hh, s.y + s.h) - Math.max(cy - hh, s.y);
          return ox > Math.min(s.w, hw * 2) * 0.3 && oy > Math.min(s.h, hh * 2) * 0.3;
        });
        s.el.hidden = s.done;
      }
      if (p.th) {
        const left = p.spots.filter(s => !s.done).length;
        p.th.dataset.st = left ? 'todo' : mine.length ? 'ok' : '';
        p.th.setAttribute('aria-label', `Page ${p.i + 1}${left ? `, ${left} place${left > 1 ? 's' : ''} to sign or date` : mine.length ? ', signed or marked' : ''}`);
      }
    }
    const all = allSpots(), n = all.filter(s => !s.done).length, np = d.pages.length;
    $('#next').hidden = !n;
    $('#nextN').textContent = n;
    $('#docSub').textContent = d.kind === 'sample' ? 'Sample document. Open your own PDF or photo to sign it.' : [
      `${np} page${np > 1 ? 's' : ''}`,
      d.kind === 'pdf' ? 'PDF' : 'Image',
      d.fields ? `${d.fields} form field${d.fields > 1 ? 's' : ''}` : '',
      d.scanning ? 'looking for places to sign…'
        : n ? `${n} place${n > 1 ? 's' : ''} to sign or date`
        : all.length ? 'every marked place is filled'
        : d.scan ? 'scanned pages, so place your signature by hand' : ''
    ].filter(Boolean).join(' · ');
    $('#undo').disabled = !S.undo.length;
    $('#redo').disabled = !S.redo.length;
    syncSel();
    markCurrent();
  }

  /* ---------- Placed items ---------- */
  const snap = () => S.items.map(o => ({ ...o }));
  function remember(list) {
    S.undo.push(list);
    if (S.undo.length > 100) S.undo.shift();
    S.redo = [];
  }
  function commit(fn) {
    remember(snap());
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

  // Items are stored as fractions of the page, plus a clockwise angle in degrees about their centre.
  const rad = deg => deg * Math.PI / 180;
  const norm = deg => { const r = ((deg % 360) + 360) % 360; return r > 180 ? r - 360 : r; };
  function half(it, p = S.doc.pages[it.page]) { // half the size of the turned item's bounding box
    const W = it.w * p.w, H = it.h * p.h, a = rad(it.r || 0), c = Math.abs(Math.cos(a)), s = Math.abs(Math.sin(a));
    return { x: (W * c + H * s) / 2 / p.w, y: (W * s + H * c) / 2 / p.h };
  }
  function fit(it, p) { // keep the whole item on the page
    const e = half(it, p), mid = (v, h) => (h >= 0.5 ? 0.5 : clamp(v, h, 1 - h));
    it.x = mid(it.x + it.w / 2, e.x) - it.w / 2;
    it.y = mid(it.y + it.h / 2, e.y) - it.h / 2;
    return it;
  }
  function resized(st, w) { // new width, with the item's own top-left corner held still
    const p = S.doc.pages[st.page], h = w * st.h / st.w, a = rad(st.r || 0), c = Math.cos(a), s = Math.sin(a);
    const dx = (w - st.w) * p.w / 2, dy = (h - st.h) * p.h / 2;
    const cx = (st.x + st.w / 2) * p.w + dx * c - dy * s, cy = (st.y + st.h / 2) * p.h + dx * s + dy * c;
    return { ...st, w, h, x: cx / p.w - w / 2, y: cy / p.h - h / 2 };
  }
  function grow(st, w) {
    const inside = o => {
      const e = half(o), cx = o.x + o.w / 2, cy = o.y + o.h / 2;
      return cx - e.x > -1e-4 && cx + e.x < 1.0001 && cy - e.y > -1e-4 && cy + e.y < 1.0001;
    };
    w = Math.max(w, Math.min(st.w, 6 / S.doc.pages[st.page].w));
    if (w <= st.w || inside(resized(st, w))) return resized(st, w);
    let lo = st.w, hi = w;
    for (let i = 0; i < 14; i++) { const m = (lo + hi) / 2; if (inside(resized(st, m))) lo = m; else hi = m; }
    return resized(st, lo);
  }

  const pos = (el, it) => {
    el.style.left = it.x * 100 + '%';
    el.style.top = it.y * 100 + '%';
    el.style.width = it.w * 100 + '%';
    el.style.height = it.h * 100 + '%';
    el.style.transform = it.r ? `rotate(${it.r}deg)` : '';
  };
  const itemEl = id => pagesEl.querySelector(`.item[data-id="${id}"]`);
  const selected = () => S.items.find(o => o.id === S.sel);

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
      el.setAttribute('aria-label', `${it.stamp ? 'Text or mark' : 'Signature'} on page ${it.page + 1}. Arrow keys move it, plus and minus resize it, square brackets turn it, Delete removes it.`);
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
      el.append(im, del);
      for (const c of ['grip', 'rot']) {
        const g = document.createElement('span');
        g.className = c;
        g.setAttribute('aria-hidden', 'true');
        if (c === 'rot') g.innerHTML = TURN_ICON;
        el.append(g);
      }
      p.layer.append(el);
    }
    if (focused) itemEl(focused)?.focus({ preventScroll: true });
    sync();
  }

  function select(id) {
    S.sel = id;
    for (const el of pagesEl.querySelectorAll('.item')) el.classList.toggle('sel', el.dataset.id === id);
    syncSel();
  }
  function removeItem(id) {
    if (S.sel === id) S.sel = null;
    commit(() => { S.items = S.items.filter(o => o.id !== id); });
    scrollEl.focus({ preventScroll: true });
    toast('Removed. Press Ctrl+Z to undo.');
  }

  // Selection bar
  const selbar = $('#selbar');
  const angle = $('#angle');
  function syncSel() {
    const it = selected();
    selbar.hidden = !it;
    document.body.classList.toggle('has-sel', !!it);
    if (!it) return;
    if (document.activeElement !== angle) angle.value = Math.round(it.r || 0);
    const many = S.doc.pages.length > 1;
    $('#allPages').hidden = !many;
    $('#offPages').hidden = !many || !it.g || S.items.filter(o => o.g === it.g).length < 2;
  }
  const edit = fn => { const it = selected(); if (it) commit(() => fn(it)); };
  const turn = (it, r) => { it.r = norm(r); fit(it); };
  $('#smaller').onclick = () => edit(it => Object.assign(it, grow(it, it.w / 1.1)));
  $('#bigger').onclick = () => edit(it => Object.assign(it, grow(it, it.w * 1.1)));
  $('#turnL').onclick = () => edit(it => turn(it, Math.round(it.r || 0) - 5));
  $('#turnR').onclick = () => edit(it => turn(it, Math.round(it.r || 0) + 5));
  let typing = null; // one undo step per visit to the angle box
  angle.addEventListener('input', () => {
    const it = selected(), v = parseFloat(angle.value);
    if (!it || !Number.isFinite(v)) return;
    if (typing !== it.id) { remember(snap()); typing = it.id; }
    turn(it, v);
    renderItems();
  });
  angle.addEventListener('blur', () => { typing = null; syncSel(); });
  $('#copyItem').onclick = () => {
    const it = selected();
    if (!it) return;
    const o = fit({ ...it, id: uid(), g: undefined, x: it.x + 0.03, y: it.y + 0.03 });
    commit(() => S.items.push(o));
    select(o.id);
  };
  $('#delItem').onclick = () => { if (S.sel) removeItem(S.sel); };

  // The same item on another page: same physical size, same relative position.
  const onPage = (it, from, to, i) => {
    const w = it.w * from.w / to.w, h = it.h * from.h / to.h;
    return fit({ ...it, id: uid(), page: i, w, h, x: it.x + it.w / 2 - w / 2, y: it.y + it.h / 2 - h / 2 }, to);
  };
  $('#allPages').onclick = () => {
    const it = selected();
    if (!it) return;
    const again = S.items.some(o => o !== it && it.g && o.g === it.g), np = S.doc.pages.length;
    commit(() => {
      const g = it.g || uid();
      S.items = S.items.filter(o => o === it || o.g !== g);
      it.g = g;
      for (const p of S.doc.pages) if (p.i !== it.page) S.items.push(onPage(it, S.doc.pages[it.page], p, p.i));
    });
    toast(again ? `Updated on all ${np} pages.` : `Placed on all ${np} pages. If you move one, press “All pages” again to update the rest.`);
  };
  $('#offPages').onclick = () => {
    const it = selected();
    if (!it?.g) return;
    commit(() => { S.items = S.items.filter(o => o === it || o.g !== it.g); it.g = undefined; });
    toast('Removed from the other pages. Press Ctrl+Z to undo.');
  };

  function viewport() {
    const r = scrollEl.getBoundingClientRect();
    return { top: Math.max(r.top, barEl.getBoundingClientRect().bottom, 0), bottom: Math.min(r.bottom, window.innerHeight) };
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
    let w = s.stamp ? Math.min(0.9, s.pt / pg.w) : 0.25;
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
    return { id: uid(), page: pi, url: s.url, stamp: !!s.stamp, r: 0, w, h, x, y };
  }
  function placeSig(s, pi, at) {
    if (!S.doc) return;
    if (pi === undefined) pi = curPage();
    const it = makeItem(s, pi, at);
    commit(() => S.items.push(it));
    select(it.id);
    const el = itemEl(it.id);
    if (el) {
      el.focus({ preventScroll: true });
      el.scrollIntoView({ block: 'nearest', behavior: glide() });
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

  // Tick and cross: press the button, then click the page wherever a mark is needed.
  const MARKS = {
    tick: { btn: $('#tick'), d: [[14, 52], [38, 76], [84, 20]] },
    cross: { btn: $('#cross'), d: [[20, 20], [76, 76], null, [76, 20], [20, 76]] }
  };
  function mark(kind) {
    const cv = document.createElement('canvas'), c = cv.getContext('2d');
    cv.width = cv.height = 96;
    c.strokeStyle = ink(false);
    c.lineWidth = 13;
    c.lineCap = c.lineJoin = 'round';
    c.beginPath();
    let pen = false;
    for (const q of MARKS[kind].d) {
      if (!q) { pen = false; continue; }
      if (pen) c.lineTo(...q); else c.moveTo(...q);
      pen = true;
    }
    c.stroke();
    return { url: cv.toDataURL('image/png'), w: 96, h: 96, stamp: true, pt: 13 };
  }
  function arm(kind) {
    S.tool = kind;
    for (const k in MARKS) MARKS[k].btn.setAttribute('aria-pressed', k === kind ? 'true' : 'false');
    document.body.classList.toggle('placing', !!kind);
  }
  for (const k in MARKS) {
    MARKS[k].btn.onclick = e => {
      if (!e.detail) { placeSig(mark(k)); return; } // pressed with the keyboard: place it straight away
      if (S.tool === k) { arm(null); return; }
      arm(k);
      select(null);
      toast(`Click the page wherever you need a ${k}. Press the button again to stop.`);
    };
  }

  // Move, resize, turn, select, delete
  pagesEl.addEventListener('pointerdown', e => {
    if (e.button > 0 || e.target.closest('.del')) return;
    const el = e.target.closest('.item');
    if (!el) { if (e.target.closest('.page') && !e.target.closest('.spot')) select(null); return; }
    e.preventDefault();
    const it = S.items.find(o => o.id === el.dataset.id);
    if (!it) return;
    select(it.id);
    el.focus({ preventScroll: true });
    const rect = S.doc.pages[it.page].el.getBoundingClientRect();
    const how = e.target.closest('.grip') ? 'size' : e.target.closest('.rot') ? 'turn' : 'move';
    const before = snap(), st = { ...it }, x0 = e.clientX, y0 = e.clientY;
    const mx = rect.left + (it.x + it.w / 2) * rect.width, my = rect.top + (it.y + it.h / 2) * rect.height;
    const at0 = Math.atan2(y0 - my, x0 - mx);
    let moved = false;
    el.setPointerCapture(e.pointerId);
    const mv = ev => {
      const px = ev.clientX - x0, py = ev.clientY - y0;
      if (!moved && Math.abs(px) + Math.abs(py) < 3) return;
      moved = true;
      if (how === 'size') {
        const a = rad(st.r || 0);
        Object.assign(it, grow(st, st.w + (px * Math.cos(a) + py * Math.sin(a)) / rect.width));
      } else if (how === 'turn') {
        let r = norm((st.r || 0) + (Math.atan2(ev.clientY - my, ev.clientX - mx) - at0) * 180 / Math.PI);
        const step = ev.shiftKey ? 15 : 90, near = Math.round(r / step) * step;
        if (ev.shiftKey || Math.abs(r - near) < 3) r = near;
        it.x = st.x;
        it.y = st.y;
        turn(it, Math.round(r * 2) / 2);
        angle.value = Math.round(it.r);
      } else {
        it.x = st.x + px / rect.width;
        it.y = st.y + py / rect.height;
        fit(it);
      }
      pos(el, it);
    };
    const up = () => {
      el.removeEventListener('pointermove', mv);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      if (moved) { remember(before); sync(); }
    };
    el.addEventListener('pointermove', mv);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  });
  pagesEl.addEventListener('click', e => {
    const del = e.target.closest('.del');
    if (del) { removeItem(del.closest('.item').dataset.id); return; }
    const pg = e.target.closest('.page');
    if (!S.tool || !pg || e.target.closest('.item, .spot, .ff')) return;
    const r = pg.getBoundingClientRect();
    placeSig(mark(S.tool), +pg.dataset.i, { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height });
  });
  pagesEl.addEventListener('focusin', e => {
    const el = e.target.closest('.item');
    if (el) { if (S.sel !== el.dataset.id) select(el.dataset.id); } else if (e.target.closest('.ff')) select(null);
  });
  pagesEl.addEventListener('keydown', e => {
    const el = e.target.closest('.item');
    if (!el || e.target !== el || e.ctrlKey || e.metaKey || e.altKey) return;
    const it = S.items.find(o => o.id === el.dataset.id);
    if (!it) return;
    const step = e.shiftKey ? 0.02 : 0.004, deg = e.shiftKey ? 15 : 1;
    let dx = 0, dy = 0, ds = 0, dr = 0;
    switch (e.key) {
      case 'ArrowLeft': dx = -step; break;
      case 'ArrowRight': dx = step; break;
      case 'ArrowUp': dy = -step; break;
      case 'ArrowDown': dy = step; break;
      case '+': case '=': ds = 1.05; break;
      case '-': case '_': ds = 1 / 1.05; break;
      case '[': case '{': dr = -deg; break;
      case ']': case '}': dr = deg; break;
      case 'Delete': case 'Backspace': e.preventDefault(); removeItem(it.id); return;
      case 'Escape': if (S.tool) return; select(null); el.blur(); return;
      default: return;
    }
    e.preventDefault();
    commit(() => {
      if (ds) Object.assign(it, grow(it, it.w * ds));
      if (dr) turn(it, (it.r || 0) + dr);
      it.x += dx;
      it.y += dy;
      fit(it);
    });
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && S.tool) { arm(null); return; }
    if (!(e.ctrlKey || e.metaKey) || e.target.closest('input, textarea, select, dialog')) return;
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
    if (files && !dlg.open) {
      document.body.classList.add('dragging');
      clearTimeout(dragT);
      dragT = setTimeout(() => document.body.classList.remove('dragging'), 200);
    }
  });
  window.addEventListener('drop', e => {
    const sid = e.dataTransfer.getData('application/x-sig'), f = e.dataTransfer.files;
    if (!sid && !f?.length) return; // text dropped into a field works as usual
    e.preventDefault();
    document.body.classList.remove('dragging');
    if (sid) {
      const pg = e.target.closest?.('.page');
      const s = S.sigs.find(x => x.id === sid);
      if (!pg || !s) return;
      const r = pg.getBoundingClientRect();
      placeSig(s, +pg.dataset.i, { x: (e.clientX - r.left) / r.width, y: (e.clientY - r.top) / r.height });
      return;
    }
    if (dlg.open) addBatch([...f]);
    else if (e.target.closest?.('#p-photo')) loadPhoto(f[0]);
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

  // The visible part of a PDF page (crop box within media box, as PDF.js shows it) and its size once /Rotate is applied.
  function pageBox(page) {
    const m = page.getMediaBox(), c = page.getCropBox();
    const x = Math.max(m.x, c.x), y = Math.max(m.y, c.y);
    const width = Math.min(m.x + m.width, c.x + c.width) - x, height = Math.min(m.y + m.height, c.y + c.height) - y;
    const b = width > 0 && height > 0 ? { x, y, width, height } : m;
    const rot = ((page.getRotation().angle % 360) + 360) % 360, side = rot % 180 !== 0;
    return { x: b.x, y: b.y, width: b.width, height: b.height, rot, w: side ? b.height : b.width, h: side ? b.width : b.height };
  }
  // Map an item (fractions of the page as displayed, turned clockwise about its centre) into PDF user space.
  function pdfPlacement(page, it, degrees) {
    const b = pageBox(page), w = it.w * b.w, h = it.h * b.h, a = rad(it.r || 0), cos = Math.cos(a), sin = Math.sin(a);
    // Bottom-left corner of the item as a fraction of the displayed page, measured from its top-left
    const u = ((it.x + it.w / 2) * b.w - w / 2 * cos - h / 2 * sin) / b.w;
    const v = ((it.y + it.h / 2) * b.h - w / 2 * sin + h / 2 * cos) / b.h;
    const [fx, fy] = b.rot === 90 ? [v, u] : b.rot === 180 ? [1 - u, v] : b.rot === 270 ? [1 - v, 1 - u] : [u, 1 - v];
    return { x: b.x + fx * b.width, y: b.y + fy * b.height, width: w, height: h, rotate: degrees(b.rot - (it.r || 0)) };
  }

  // Text the PDF's built-in font can't write (₱, 日本語, emoji…) is drawn as a picture inside the field instead.
  async function pictureField(out, field, value, multi, font) {
    const P = window.PDFLib, ctx = out.context;
    try { // the field's own border and background, with no text
      if (field instanceof P.PDFTextField) field.setText(''); else field.clear();
      field.defaultUpdateAppearances(font);
    } catch (err) { console.warn('Field border left out:', err); }
    for (const wd of field.acroField.getWidgets()) {
      const r = wd.getRectangle(), k = 4, pad = 2 * k;
      const cv = document.createElement('canvas'), c = cv.getContext('2d');
      cv.width = Math.max(1, Math.round(r.width * k));
      cv.height = Math.max(1, Math.round(r.height * k));
      const fs = answerSize(ownSize(wd, field), r.height, multi) * k, room = cv.width - 2 * pad;
      c.font = `${fs}px Inter, system-ui, sans-serif`;
      c.fillStyle = '#000';
      c.textBaseline = 'middle';
      const lines = [];
      if (multi) {
        for (const para of value.split(/\r?\n/)) {
          let line = '';
          for (const word of para.split(/(?<=\s)/)) {
            if (line && c.measureText(line + word).width > room) { lines.push(line); line = word; } else line += word;
          }
          lines.push(line);
        }
      } else lines.push(value.replace(/\s+/g, ' '));
      lines.forEach((t, i) => { if (t) c.fillText(t, pad, multi ? pad + fs * (0.6 + i * 1.2) : cv.height / 2, Math.max(1, room)); });
      const png = await out.embedPng(cv.toDataURL('image/png'));
      const back = wd.dict.lookup(P.PDFName.of('AP'))?.get(P.PDFName.of('N')), under = back instanceof P.PDFRef;
      const form = ctx.formXObject(
        [...(under ? [P.drawObject('Back')] : []), P.pushGraphicsState(), P.concatTransformationMatrix(r.width, 0, 0, r.height, 0, 0), P.drawObject('Im'), P.popGraphicsState()],
        { BBox: ctx.obj([0, 0, r.width, r.height]), Matrix: ctx.obj([1, 0, 0, 1, 0, 0]), Resources: ctx.obj({ XObject: under ? { Im: png.ref, Back: back } : { Im: png.ref } }) });
      wd.setNormalAppearance(ctx.register(form));
    }
    field.acroField.dict.set(P.PDFName.of('V'), P.PDFHexString.fromText(value));
  }

  const ownDA = (wd, field) => wd.getDefaultAppearance() ?? field.acroField.getDefaultAppearance() ?? '';
  const ownSize = (wd, field) => +(ownDA(wd, field).match(/([\d.]+)\s+Tf/)?.[1] ?? 0);
  // Write down an exact text size for each box, shrinking long answers until they fit.
  function sizeField(field, text, multi, font) {
    for (const wd of field.acroField.getWidgets()) {
      const r = wd.getRectangle(), room = Math.max(8, r.width - 6);
      let size = answerSize(ownSize(wd, field), r.height, multi);
      const fits = s => {
        if (!multi) return font.widthOfTextAtSize(text, s) <= room;
        let lines = 0;
        for (const para of text.split(/\r?\n/)) {
          let w = 0;
          lines++;
          for (const word of para.replace(/\t/g, '    ').split(/(?<= )/)) {
            const n = font.widthOfTextAtSize(word, s);
            if (w && w + n > room) { lines++; w = n; } else w += n;
          }
        }
        return lines * font.heightAtSize(s) * 1.2 <= r.height - 4;
      };
      while (size > 4 && !fits(size)) size = Math.max(4, size - 0.5);
      const da = ownDA(wd, field), tf = /([\d.]+)(\s+Tf)/;
      wd.setDefaultAppearance(tf.test(da) ? da.replace(tf, (_, n, t) => size + t) : `/Helv ${size} Tf 0 g`);
    }
  }

  // Write the answers back into the PDF's own fields. Only fields the user changed are touched.
  // lock: false keeps them fillable, true merges them into the page, 'flag' marks them read-only.
  async function fillForm(out, d, lock) {
    const P = window.PDFLib, Off = P.PDFName.of('Off'), form = out.getForm(), font = form.getDefaultFont();
    for (const name of d.dirty) {
      const f = form.getFieldMaybe(name), v = d.values.get(name);
      if (!f) throw new Error('Form field not found: ' + name);
      if (f instanceof P.PDFCheckBox || f instanceof P.PDFRadioGroup) {
        let val = Off, known = false;
        for (const wd of f.acroField.getWidgets()) {
          const on = wd.getOnValue(), hit = !!on && on.decodeText() === v;
          if (on) known = true;
          if (hit) val = on;
          wd.setAppearanceState(hit ? on : Off);
        }
        if (known) f.acroField.dict.set(P.PDFName.of('V'), val);
        else if (f instanceof P.PDFCheckBox) { if (v !== 'Off') f.check(); else f.uncheck(); }
        if (f.needsAppearancesUpdate()) f.defaultUpdateAppearances();
        continue;
      }
      const multi = f instanceof P.PDFTextField && f.isMultiline();
      const text = Array.isArray(v) ? v.join(', ') : v;
      let plain = true;
      try { font.encodeText(text.replace(/\s+/g, ' ')); } catch { plain = false; }
      if (plain) {
        try {
          if (f instanceof P.PDFTextField) f.setText(text);
          else if (v.length) f.select(v);
          else f.clear();
          if (!(f instanceof P.PDFTextField && f.isCombed())) sizeField(f, text, multi, font);
          f.defaultUpdateAppearances(font);
          continue;
        } catch (err) { console.warn('Field drawn as a picture instead:', name, err); }
      }
      await pictureField(out, f, text, multi, font);
    }
    if (!lock) return;
    if (lock === 'flag') { for (const f of form.getFields()) f.enableReadOnly(); return; }
    for (const f of form.getFields()) {
      if (f instanceof P.PDFSignature) { // empty signature boxes have nothing to draw, so just take them out
        const refs = f.acroField.getWidgets().map(wd => out.context.getObjectRef(wd.dict));
        form.acroForm.removeField(f.acroField);
        for (const ref of refs) if (ref) out.context.delete(ref);
      } else if (!d.dirty.has(f.getName()) && f.needsAppearancesUpdate()) f.defaultUpdateAppearances(font);
    }
    form.flatten({ updateFieldAppearances: false });
    // Clear the page entries that pointed at the removed fields
    for (const page of out.getPages()) {
      const list = page.node.Annots();
      for (let i = (list?.size() ?? 0) - 1; i >= 0; i--) if (!list.lookup(i)) list.remove(i);
    }
  }

  // items: a list, or a function that gets the page sizes and returns the list.
  async function buildPdf(d, items, lock) {
    await need(LIB.pdflib);
    const { PDFDocument, degrees } = window.PDFLib;
    let out;
    if (d.kind === 'pdf') {
      out = await PDFDocument.load(d.bytes);
      if (d.fields && (d.dirty.size || lock)) {
        try {
          await fillForm(out, d, lock);
        } catch (err) {
          if (lock !== true) throw err;
          console.warn('The fields could not be merged into the page, so they are set to read-only.', err);
          return buildPdf(d, items, 'flag');
        }
      }
    } else {
      out = await PDFDocument.create();
      for (const p of d.pages) {
        const jpg = await out.embedJpg(toJpeg(p.img));
        out.addPage([p.w, p.h]).drawImage(jpg, { x: 0, y: 0, width: p.w, height: p.h });
      }
    }
    const list = typeof items === 'function' ? items(out.getPages().map(pageBox)) : items;
    const cache = new Map();
    for (const it of list) {
      const page = out.getPage(it.page);
      let im = cache.get(it.url);
      if (!im) { im = await out.embedPng(it.url); cache.set(it.url, im); }
      page.drawImage(im, pdfPlacement(page, it, degrees));
    }
    return out.save({ updateFieldAppearances: false });
  }

  $('#dl').onclick = async () => {
    const d = S.doc;
    if (!S.items.length && !d.dirty.size) { toast('Place your signature on the document first.'); return; }
    const btn = $('#dl');
    busy(btn, true);
    try {
      const bytes = await buildPdf(d, snap(), $('#lock').checked);
      saveFile(`${d.file}-signed.pdf`, new Blob([bytes], { type: 'application/pdf' }));
      const left = d.kind === 'pdf' ? allSpots().filter(s => !s.done).length : 0;
      toast(left ? `Downloaded. ${left} marked place${left > 1 ? 's are' : ' is'} still empty.` : 'Signed PDF downloaded.');
    } catch (err) {
      console.error(err);
      toast(err.lib ? "Couldn't load the PDF tools. Check your connection, then try again."
        : "Couldn't create the PDF. Print the original to a new PDF, open that copy and try again.", true);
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
        const si = await loadImg(it.url), w = it.w * cv.width, h = it.h * cv.height;
        c.save();
        c.translate((it.x + it.w / 2) * cv.width, (it.y + it.h / 2) * cv.height);
        c.rotate(rad(it.r || 0));
        c.drawImage(si, -w / 2, -h / 2, w, h);
        c.restore();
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

  /* ---------- Several files ---------- */
  const dlg = $('#batch');
  const bList = $('#bList');
  let batch = [], working = false;

  function addBatch(files) {
    if (working) return 0;
    let n = 0;
    for (const f of files) {
      if (!isPdf(f) && !f.type.startsWith('image/')) continue;
      if (batch.some(b => b.file.name === f.name && b.file.size === f.size && b.file.lastModified === f.lastModified)) continue;
      batch.push({ file: f, st: '', msg: 'Ready' });
      n++;
    }
    if (dlg.open) {
      $('#bDone').textContent = n < files.length ? 'Some files were left out: already listed, or not a PDF or image.' : '';
      renderBatch();
    }
    $('#bCount').textContent = batch.length || '';
    return n;
  }
  function renderBatch() {
    const n = S.items.length;
    $('#bNote').textContent = n
      ? `${n === 1 ? 'The item' : `The ${n} items`} you placed on “${S.doc.name}” will go in the same ${n === 1 ? 'spot' : 'spots'} on every file below.${S.doc.dirty.size ? ' Form answers aren’t copied.' : ''}`
      : 'Close this and place your signature on the open document first. It becomes the pattern for the other files.';
    bList.textContent = '';
    for (const b of batch) {
      const li = document.createElement('li');
      li.dataset.st = b.st;
      const nm = document.createElement('span');
      nm.className = 'bn';
      nm.textContent = nm.title = b.file.name;
      const ms = document.createElement('span');
      ms.className = 'bm';
      ms.textContent = b.msg;
      const x = document.createElement('button');
      x.type = 'button';
      x.className = 'bx';
      x.disabled = working;
      x.setAttribute('aria-label', `Remove ${b.file.name} from the list`);
      x.innerHTML = X_ICON;
      x.onclick = () => { batch = batch.filter(o => o !== b); $('#bCount').textContent = batch.length || ''; renderBatch(); $('#bAdd').focus(); };
      li.append(nm, ms, x);
      bList.append(li);
    }
    bList.hidden = !batch.length;
    $('#bEmpty').hidden = !!batch.length;
    $('#bGo').disabled = working || !n || !batch.length;
    $('#bGo span').textContent = batch.length > 1 ? `Sign ${batch.length} files` : batch.length ? 'Sign 1 file' : 'Sign files';
    $('#bAdd').disabled = $('#bClose').disabled = working;
  }
  $('#several').onclick = () => {
    const last = S.doc.pages.length - 1;
    const end = last > 0 && S.items.length > 0 && S.items.every(o => o.page === last);
    document.querySelector(`input[name=from][value=${end ? 'end' : 'start'}]`).checked = true;
    for (const b of batch) { b.st = ''; b.msg = 'Ready'; }
    $('#bDone').textContent = '';
    renderBatch();
    dlg.showModal();
  };
  $('#bAdd').onclick = () => $('#bFile').click();
  $('#bFile').onchange = e => { addBatch([...e.target.files]); e.target.value = ''; };
  $('#bClose').onclick = () => dlg.close();
  dlg.addEventListener('cancel', e => { if (working) e.preventDefault(); });

  $('#bGo').onclick = async () => {
    const d = S.doc, items = snap(), n = d.pages.length;
    const fromEnd = document.querySelector('input[name=from]:checked').value === 'end';
    const go = $('#bGo'), done = [], names = new Set();
    working = true;
    busy(go, true);
    $('#bDone').textContent = '';
    for (const b of batch) { b.st = ''; b.msg = 'Waiting'; }
    try {
      await need(LIB.pdflib);
      for (const b of batch) {
        b.msg = 'Signing…';
        renderBatch();
        let pages = [];
        try {
          let src;
          if (isPdf(b.file)) src = { kind: 'pdf', bytes: await b.file.arrayBuffer() };
          else {
            pages = await readImages([b.file]);
            if (!pages.length) throw Object.assign(new Error('Image failed'), { say: 'Skipped: it couldn’t be opened' });
            src = { kind: 'images', pages };
          }
          let missing = 0;
          const bytes = await buildPdf(src, boxes => {
            const list = [];
            for (const it of items) {
              const i = fromEnd ? boxes.length - (n - it.page) : it.page;
              if (i < 0 || i >= boxes.length) { missing++; continue; }
              list.push(onPage(it, d.pages[it.page], boxes[i], i));
            }
            if (!list.length) throw Object.assign(new Error('No matching page'), { say: 'Skipped: it doesn’t have that page' });
            return list;
          });
          const base = baseName(b.file.name) + '-signed';
          let name = base + '.pdf';
          for (let k = 2; names.has(name.toLowerCase()); k++) name = `${base} (${k}).pdf`;
          names.add(name.toLowerCase());
          done.push({ name, bytes });
          b.st = missing ? 'part' : 'ok';
          b.msg = missing ? `Signed, but ${missing} item${missing > 1 ? 's' : ''} had no matching page` : 'Signed';
        } catch (err) {
          b.st = 'bad';
          b.msg = err.say || (/encrypted/i.test(err.message) ? 'Skipped: this PDF is locked' : 'Skipped: it couldn’t be read');
        } finally {
          for (const p of pages) if (p.url) URL.revokeObjectURL(p.url);
        }
        renderBatch();
        await wait(0);
      }
      if (done.length === 1) saveFile(done[0].name, new Blob([done[0].bytes], { type: 'application/pdf' }));
      else if (done.length) {
        await need(LIB.zip);
        const zip = new window.JSZip();
        for (const o of done) zip.file(o.name, o.bytes);
        saveFile('signed-documents.zip', await zip.generateAsync({ type: 'blob' }));
      }
      $('#bDone').textContent = !done.length ? 'No files were signed. The reason is beside each one.'
        : `${done.length} of ${batch.length} file${batch.length > 1 ? 's' : ''} signed and downloaded${done.length > 1 ? ' as a zip' : ''}.`;
    } catch (err) {
      console.error(err);
      $('#bDone').textContent = err.lib ? 'The PDF tools couldn’t load, so nothing was downloaded. Check your connection, then try again.' : 'Something went wrong, so nothing was downloaded. Try again.';
      for (const b of batch) { b.st = ''; b.msg = 'Ready'; }
    } finally {
      working = false;
      busy(go, false);
      renderBatch();
    }
  };

  /* ---------- Sign with a phone ---------- */
  // The QR code carries a random address and a random key. The two browsers connect directly where they can, and
  // everything sent is encrypted with that key, which the connection service never sees.
  const phStat = $('#phStat'), phBox = $('#phBox'), phRetry = $('#phRetry');
  let phone = null;
  const phoneSay = (msg, st = '') => { phStat.textContent = msg; phStat.dataset.st = st; };

  async function startPhone() {
    if (phone) return;
    const me = phone = { peer: null, linked: false, url: '' };
    phRetry.hidden = phBox.hidden = true;
    phoneSay('Getting a code…');
    const fail = msg => {
      if (phone !== me) return;
      phone = null;
      me.peer?.destroy();
      phBox.hidden = true;
      phRetry.hidden = false;
      phoneSay(msg, 'bad');
    };
    try {
      if (!navigator.onLine) throw Object.assign(new Error('Offline'), { lib: true });
      await Promise.all([need(LIB.qr), need(LIB.peer)]);
      const raw = crypto.getRandomValues(new Uint8Array(16));
      const key = await window.SigInk.importKey(raw);
      const id = 'sigx' + [...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(16).padStart(2, '0')).join('');
      const peer = me.peer = new window.Peer(id);
      const slow = setTimeout(() => { if (!me.url) fail('The connection service isn’t answering. Try again in a moment.'); }, 20000);
      peer.on('open', () => {
        clearTimeout(slow);
        if (phone !== me || me.url) return;
        me.url = new URL('phone.html', location.href).href.split(/[?#]/)[0] + '#' + id + '.' + window.SigInk.b64(raw);
        const qr = window.qrcode(0, 'M');
        qr.addData(me.url);
        qr.make();
        $('#phQr').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
        phBox.hidden = false;
        phoneSay('Scan this with your phone’s camera.');
      });
      peer.on('connection', conn => {
        conn.on('data', data => receive(me, key, conn, data));
        conn.on('close', () => { if (phone === me && me.linked === conn) { me.linked = false; phoneSay('Phone disconnected. Scan the code again to reconnect.'); } });
      });
      // Lost the service (laptop slept, Wi-Fi changed): keep the same code and reconnect.
      peer.on('disconnected', () => setTimeout(() => { if (phone === me && !peer.destroyed && peer.disconnected) peer.reconnect(); }, 2000));
      peer.on('error', err => {
        clearTimeout(slow);
        console.warn('Phone link:', err.type, err.message);
        if (!me.url) fail('Couldn’t reach the connection service. Check your internet, then try again.');
      });
    } catch (err) {
      if (!err.lib) console.error(err);
      fail(navigator.onLine ? 'The phone tools couldn’t load. Try again.' : 'You’re offline. Signing with a phone needs internet; everything else here works without it.');
    }
  }
  async function receive(me, key, conn, data) {
    if (phone !== me) return;
    let msg;
    try {
      if (!(data instanceof ArrayBuffer || ArrayBuffer.isView(data)) || data.byteLength > 12e6) throw new Error('Unexpected data');
      msg = await window.SigInk.unseal(key, ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : data);
    } catch {
      conn.close(); // not encrypted with this code's key, so not from this phone
      return;
    }
    me.linked = conn;
    phoneSay('Phone connected. Sign on its screen, or photograph a signature.', 'ok');
    try {
      if (msg.kind === 1) {
        const o = JSON.parse(new TextDecoder().decode(msg.body));
        const list = o.map(s => s.map(([x, y, t, p]) => ({ x, y, t, p: p || 0 }))).filter(s => s.length), all = list.flat();
        if (!all.length || !all.every(q => Number.isFinite(q.x + q.y + q.t + q.p))) throw new Error('Unreadable signature');
        // Enlarge the signature to fill the pad, so it stays sharp on the page
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const q of all) { x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y); }
        const k = Math.min(pad.width * 0.9 / Math.max(x1 - x0, 1), pad.height * 0.84 / Math.max(y1 - y0, 1), 6);
        for (const q of all) { q.x = pad.width / 2 + (q.x - (x0 + x1) / 2) * k; q.y = pad.height / 2 + (q.y - (y0 + y1) / 2) * k; }
        strokes = list;
        setMode('draw');
        toast('Your signature arrived from your phone.');
      } else if (msg.kind === 2) {
        if (!await loadPhoto(new File([msg.body], 'phone.jpg', { type: 'image/jpeg' }))) throw new Error('Unreadable photo');
        toast('Your photo arrived from your phone. Drag across it to crop to the signature.');
      }
      conn.send('ok');
    } catch (err) {
      console.error(err);
      conn.send('bad');
    }
  }
  phRetry.onclick = startPhone;
  $('#phCopy').onclick = async () => {
    try { await navigator.clipboard.writeText(phone.url); toast('Link copied. Open it on your phone.'); } catch { toast('Couldn’t copy the link. Scan the code instead.', true); }
  };
  window.addEventListener('pagehide', () => { phone?.peer?.destroy(); phone = null; });
  window.addEventListener('pageshow', e => { if (e.persisted && S.mode === 'phone') startPhone(); });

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
    const spots = cols.flatMap(([x]) => [
      { kind: 'sign', x: x / k, w: colW / k, y: sigY / k - 36, h: 36, line: sigY / k },
      { kind: 'date', x: x / k, w: colW / k * 0.6, y: dateY / k - 20, h: 20, line: dateY / k }
    ]);
    return { url: cv.toDataURL('image/png'), sigX: (M + colW + gap) / W, sigY: sigY / H, dateY: dateY / H, spots };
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
    setDoc({ kind: 'sample', name: 'Sample agreement', file: 'sample-agreement', pages: [{ img, w: 612, h: 792, spots: sd.spots }] });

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
        const r = el.getBoundingClientRect(), d = scrollEl.getBoundingClientRect();
        scrollEl.scrollTop += r.top - d.top - d.height * 0.5;
      }
    }
    setTimeout(() => need(LIB.pdflib).catch(() => null), 1500);
  }

  // Works offline once visited, and can be installed as an app.
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    window.addEventListener('load', () => setTimeout(() => navigator.serviceWorker.register('sw.js').catch(err => console.warn('Offline mode is unavailable:', err)), 1500));
  }
  let installer = null;
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installer = e; $('#install').hidden = false; });
  window.addEventListener('appinstalled', () => { $('#install').hidden = true; toast('Installed. It opens from your apps, even without internet.'); });
  $('#install').onclick = async () => {
    if (!installer) return;
    installer.prompt();
    await installer.userChoice;
    installer = null; // a prompt can only be used once
    $('#install').hidden = true;
  };

  boot().catch(err => {
    console.error(err);
    toast('Something went wrong while loading. Reload the page to try again.', true);
  });
}
