'use strict';
// Pen rendering shared by the main page and the phone page.
window.SigInk = (() => {
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });

  // Strokes are lists of { x, y, t, p }. Faster movement (or lighter pen pressure) draws a thinner line.
  function paint(ctx, strokes, color, base) {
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

  // Encrypted messages between phone and computer: 12-byte IV, then AES-GCM data. The key only travels in the QR code.
  const b64 = u8 => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const unb64 = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
  const importKey = raw => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  // kind: 0 hello, 1 pen strokes (JSON), 2 photo (JPEG)
  async function seal(key, kind, body) {
    const plain = new Uint8Array(body.length + 1);
    plain[0] = kind;
    plain.set(body, 1);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const enc = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain));
    const out = new Uint8Array(12 + enc.length);
    out.set(iv);
    out.set(enc, 12);
    return out;
  }
  async function unseal(key, data) {
    const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
    const plain = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: u8.slice(0, 12) }, key, u8.slice(12)));
    return { kind: plain[0], body: plain.slice(1) };
  }

  return { paint, b64, unb64, importKey, seal, unseal };
})();
