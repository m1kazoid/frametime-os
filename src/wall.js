'use strict';
// Shared wallpaper drawing: the app preview, the PNG for Windows and the live wall.html use the same code.
const WALL_COLORS = [['Белый', '255,255,255'], ['Лёд', '190,225,235'], ['Огонь', '255,120,70'], ['Розовый', '255,110,180']];
const WALL_BUILTIN = [['Стекло', [30, 20]], ['Графит', [30, 20]], ['Туман', [50, 30]]];
const WALL_MEDIA = [['u1.jpg', 'Я бы убивал'], ['u2.jpg', 'Мне сегодня 11'], ['u3.jpg', '67 евро'], ['u4.jpg', 'Adidas'], ['u5.jpg', 'Мобилизация'], ['u6.jpg', 'Бродяги'],
  ['u7.jpg', 'Нажал на компутер'], ['u8.jpg', 'Включаю ноутбук'], ['u9.jpg', 'Adidas-сигнал'], ['u10.jpg', 'Человек-паук'], ['u11.jpg', 'Шукає ТЦК']];

function wallRgb(c) { return c.color < WALL_COLORS.length ? WALL_COLORS[c.color][1] : `${c.r},${c.g},${c.b}`; }
// On a white glow the "OS" needs some colour of its own; ice reads as white-ish but still visible.
function wallOsRgb(c) { const v = wallRgb(c); return v === '255,255,255' ? '190,225,235' : v; }

// Draws built-in wallpaper k into a w×h canvas area. dx/dy shift the light in % (animation).
function wallPaint(g, k, rgb, w, h, dx, dy) {
  const [bx, by] = WALL_BUILTIN[k][1];
  const x = ((bx + (dx || 0)) / 100) * w, y = ((by + (dy || 0)) / 100) * h;
  const big = Math.hypot(w, h);
  const rad = (cx, cy, r, a) => { const gr = g.createRadialGradient(cx, cy, 0, cx, cy, r); gr.addColorStop(0, `rgba(${rgb},${a})`); gr.addColorStop(1, `rgba(${rgb},0)`); g.fillStyle = gr; g.fillRect(0, 0, w, h); };
  if (k === 1) {
    const lg = g.createLinearGradient(0, 0, w * 0.35, h); lg.addColorStop(0, '#3A3A3A'); lg.addColorStop(0.7, '#0A0A0A'); lg.addColorStop(1, '#0A0A0A');
    g.fillStyle = lg; g.fillRect(0, 0, w, h);
    rad(x, y, big * 0.55 * 0.71, 0.28);
    return;
  }
  g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
  if (k === 0) { rad(x, y, big * 0.45 * 0.71, 0.55); rad(w * 0.8, h * 0.85, big * 0.4 * 0.71, 0.16); return; }
  // Туман: light rising from below the bottom edge, stretched wide.
  const gr = g.createRadialGradient(0, 0, 0, 0, 0, h * 0.95); gr.addColorStop(0, `rgba(${rgb},0.6)`); gr.addColorStop(1, `rgba(${rgb},0)`);
  g.save(); g.translate(x, y + h * 0.9); g.scale(1.6, 1); g.fillStyle = gr; g.fillRect(-w, -2 * h, 2 * w, 3 * h); g.restore();
}

function wallCover(g, img, w, h, fit) {
  g.fillStyle = '#000'; g.fillRect(0, 0, w, h);
  const iw = img.naturalWidth || img.width, ih = img.naturalHeight || img.height;
  const s = fit === 'center' ? 1 : fit === 'fit' ? Math.min(w / iw, h / ih) : Math.max(w / iw, h / ih);
  const dw = iw * s, dh = ih * s;
  g.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh);
}

function wallName(g, c, w, h) {
  const size = Math.round(Math.min(w, h * 1.8) * 0.06);
  g.font = `900 ${size}px Unbounded, Inter, sans-serif`;
  g.textBaseline = 'middle';
  const a = 'Frametime', b = 'OS', gap = size * 0.28;
  const wa = g.measureText(a).width, wb = g.measureText(b).width;
  const x0 = (w - wa - gap - wb) / 2;
  g.shadowColor = 'rgba(0,0,0,0.45)'; g.shadowBlur = size * 0.9; g.shadowOffsetY = size * 0.12;
  g.fillStyle = '#fff'; g.fillText(a, x0, h / 2);
  g.fillStyle = `rgb(${wallOsRgb(c)})`; g.fillText(b, x0 + wa + gap, h / 2);
  g.shadowColor = 'transparent';
}

// One frame of the whole desktop. mons: [{x,y,w,h}] in canvas pixels; each monitor gets its own picture.
function wallFrame(g, c, img, mons, dx, dy) {
  for (const m of mons) {
    g.save(); g.translate(m.x, m.y); g.beginPath(); g.rect(0, 0, m.w, m.h); g.clip();
    if (c.src === 'builtin') wallPaint(g, c.k, wallRgb(c), m.w, m.h, dx, dy); else if (img) wallCover(g, img, m.w, m.h, c.fit); else { g.fillStyle = '#000'; g.fillRect(0, 0, m.w, m.h); }
    if (c.name) wallName(g, c, m.w, m.h);
    g.restore();
  }
}

// Slow drift of the light, same curve as the design.
function wallDrift(t) { return [Math.sin(t * 0.35) * 7 + Math.sin(t * 0.13) * 5, Math.cos(t * 0.29) * 6]; }
