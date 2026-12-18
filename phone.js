'use strict';
// The phone side of "sign with your phone". The address after # holds the computer's one-time id and the encryption key;
// browsers never send that part of an address to a server.
{
  const $ = s => document.querySelector(s);
  const stat = $('#stat'), send = $('#send'), photo = $('#photo'), file = $('#file'), box = $('#box');
  const pad = $('#pad'), ctx = pad.getContext('2d');
  const say = (msg, st = '') => { stat.textContent = msg; stat.dataset.st = st; };

  /* ---------- Pad ---------- */
  let strokes = [], stroke = null, W = 0, H = 0;
  function draw() {
    // Drawn at the computer's scale (its pad shows 1000 units across about 350 px), so the line looks the same there
    const z = 2.8, k = pad.width / W / z;
    ctx.setTransform(k, 0, 0, k, 0, 0);
    ctx.clearRect(0, 0, W * z, H * z);
    window.SigInk.paint(ctx, strokes.map(s => s.map(p => ({ ...p, x: p.x * z, y: p.y * z }))), '#111111', 8);
  }
  function size() {
    const r = box.getBoundingClientRect();
    if (!r.width || !r.height || (r.width === W && r.height === H)) return;
    if (W && strokes.length) { // phone turned: keep the signature, scaled to fit
      const k = Math.min(r.width / W, r.height / H), ox = (r.width - W * k) / 2, oy = (r.height - H * k) / 2;
      strokes = strokes.map(s => s.map(p => ({ ...p, x: p.x * k + ox, y: p.y * k + oy })));
      stroke = null;
    }
    W = r.width;
    H = r.height;
    const d = Math.min(3, window.devicePixelRatio || 1);
    pad.width = Math.round(W * d);
    pad.height = Math.round(H * d);
    draw();
  }
  new ResizeObserver(size).observe(box);
  size();

  const pt = e => {
    const r = pad.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top, t: e.timeStamp, p: e.pointerType === 'pen' ? e.pressure : 0 };
  };
  let active = null; // one finger at a time, so a resting palm doesn't scribble
  pad.addEventListener('pointerdown', e => {
    if (active !== null || e.button > 0) return;
    e.preventDefault();
    active = e.pointerId;
    pad.setPointerCapture(e.pointerId);
    stroke = [pt(e)];
    strokes.push(stroke);
    draw();
    update();
  });
  pad.addEventListener('pointermove', e => {
    if (e.pointerId !== active || !stroke) return;
    const list = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    for (const c of list.length ? list : [e]) stroke.push(pt(c));
    draw();
  });
  const end = e => { if (e.pointerId === active) { active = null; stroke = null; } };
  pad.addEventListener('pointerup', end);
  pad.addEventListener('pointercancel', end);
  $('#clear').onclick = () => { strokes = []; draw(); update(); };

  /* ---------- Connection ---------- */
  let key = null, conn = null, peer = null, ready = false, busy = false, waiting = null, tries = 0;
  const update = () => {
    send.disabled = !ready || busy || !strokes.length;
    photo.disabled = !ready || busy;
    send.textContent = busy ? 'Sending…' : 'Send to computer';
  };
  update();

  async function start() {
    const m = location.hash.slice(1).match(/^(sigx[0-9a-f]{24})\.([\w-]{22})$/);
    if (!m) { say('Open the Phone tab on your computer and scan the code there.', 'bad'); return; }
    try {
      key = await window.SigInk.importKey(window.SigInk.unb64(m[2]));
    } catch {
      say('This browser can’t open a secure link. Try Safari or Chrome.', 'bad');
      return;
    }
    connect(m[1]);
  }
  function connect(id) {
    peer = new window.Peer();
    const lost = msg => {
      ready = false;
      settle(false);
      update();
      if (tries++ < 2) {
        say('Reconnecting…');
        peer.destroy();
        setTimeout(() => connect(id), 1500);
      } else say(msg, 'bad');
    };
    const mine = peer;
    const late = setTimeout(() => { if (mine === peer && !ready) lost('Couldn’t reach your computer. Put both devices on the same Wi-Fi, then scan the code again.'); }, 20000);
    peer.on('open', () => {
      if (mine !== peer || conn?.open) return;
      conn = peer.connect(id, { reliable: true });
      conn.on('open', async () => conn.send(await window.SigInk.seal(key, 0, new Uint8Array(0))));
      conn.on('data', d => {
        if (mine !== peer) return;
        if (!ready) {
          clearTimeout(late);
          ready = true;
          tries = 0;
          say('Connected to your computer.', 'ok');
          update();
          return;
        }
        settle(d === 'ok');
      });
      conn.on('close', () => { if (mine === peer) { clearTimeout(late); lost('Disconnected. Open the Phone tab on your computer and scan the code again.'); } });
    });
    peer.on('error', err => {
      console.warn(err.type, err.message);
      if (mine !== peer || ready) return;
      clearTimeout(late);
      lost(err.type === 'peer-unavailable' ? 'That code has expired. Scan the new one on your computer.' : 'Couldn’t connect. Check your internet, then scan the code again.');
    });
  }
  // Wait for the computer to say it got the message
  function settle(ok) { if (waiting) { const w = waiting; waiting = null; w(ok); } }
  async function deliver(kind, body, done) {
    busy = true;
    update();
    let ok = false;
    try {
      const msg = await window.SigInk.seal(key, kind, body);
      const reply = new Promise(r => { waiting = r; setTimeout(() => { if (waiting === r) settle(false); }, 25000); });
      conn.send(msg);
      ok = await reply;
    } catch (err) {
      console.error(err);
    }
    busy = false;
    update();
    if (ok) say(done, 'ok');
    else if (ready) say('That didn’t arrive. Try sending it again.', 'bad');
    return ok;
  }
  send.onclick = () => {
    const t0 = strokes[0][0].t, r1 = v => Math.round(v * 10) / 10;
    const data = strokes.map(s => s.map(p => [r1(p.x), r1(p.y), r1(p.t - t0), Math.round(p.p * 100) / 100]));
    deliver(1, new TextEncoder().encode(JSON.stringify(data)), 'Sent. It’s on your computer now. You can sign again to replace it.');
  };
  photo.onclick = () => file.click();
  file.onchange = async () => {
    const f = file.files[0];
    file.value = '';
    if (!f) return;
    const url = URL.createObjectURL(f);
    try {
      const im = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
      const k = Math.min(1, 1600 / Math.max(im.naturalWidth, im.naturalHeight)), cv = document.createElement('canvas');
      cv.width = Math.round(im.naturalWidth * k);
      cv.height = Math.round(im.naturalHeight * k);
      const c = cv.getContext('2d');
      c.fillStyle = '#fff';
      c.fillRect(0, 0, cv.width, cv.height);
      c.drawImage(im, 0, 0, cv.width, cv.height);
      const blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.88));
      await deliver(2, new Uint8Array(await blob.arrayBuffer()), 'Photo sent. Crop it on your computer.');
    } catch {
      say('That photo couldn’t be opened. Try another one.', 'bad');
    } finally {
      URL.revokeObjectURL(url);
    }
  };
  window.addEventListener('pagehide', () => peer?.destroy());
  window.addEventListener('pageshow', e => { if (e.persisted) location.reload(); });
  window.addEventListener('hashchange', () => location.reload());
  start();
}
