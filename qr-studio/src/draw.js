// ─────────────────────────────────────────────────────────────
// 畫圖用的基本工具：亂數、顏色、向量形狀、等高線
// 座標單位一律是「格」，輸出時乘 100 取整數（1 格 = 100 單位），檔案小又不失真
// ─────────────────────────────────────────────────────────────
export const U = 100;
const R = v => Math.round(v * U);
export const lerp = (a, b, t) => a + (b - a) * t;
export const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));

// ── 固定種子的亂數（同一個種子永遠畫出同一張）────────────────
export function rng(seed) {
  let a = (seed * 2654435761) >>> 0 || 1;
  const f = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  f.int = n => Math.floor(f() * n);
  f.pick = list => list[Math.floor(f() * list.length)];
  f.range = (lo, hi) => lo + f() * (hi - lo);
  f.shuffle = list => {
    for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(f() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
    return list;
  };
  return f;
}
// 跟座標綁定的亂數：不管先畫誰，同一格永遠拿到同一個值
export const hash = (x, y, s = 0) => {
  let h = Math.imul(x + 1013, 374761393) ^ Math.imul(y + 4591, 668265263) ^ Math.imul(s + 7, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1103515245);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

// ── 顏色 ─────────────────────────────────────────────────────
// 掃描器只看明暗，不看顏色。所以顏色用「色相 + 鮮豔度」描述，
// 明暗另外用 luma（0 黑 ~ 1 白）指定，換什麼色都不會動到可讀性。
function oklch(L, C, h) {
  const a = C * Math.cos(h * Math.PI / 180), b = C * Math.sin(h * Math.PI / 180);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}
const gamma = v => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
const degamma = v => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

function rgbAt(L, C, h) {
  let lo = 0, hi = 1;
  const ok = c => c.every(v => v >= -0.0005 && v <= 1.0005);
  if (!ok(oklch(L, C, h))) {
    for (let i = 0; i < 12; i++) { const mid = (lo + hi) / 2; if (ok(oklch(L, C * mid, h))) lo = mid; else hi = mid; }
    C *= lo;
  }
  return oklch(L, C, h).map(v => gamma(clamp(v)));
}
export const lumaOf = ([r, g, b]) => 0.299 * r + 0.587 * g + 0.114 * b;
const cache = new Map();
export function tone(h, c, y) {
  const key = `${h.toFixed(1)}|${c.toFixed(3)}|${y.toFixed(3)}`;
  if (!cache.has(key)) {
    let lo = 0, hi = 1;
    for (let i = 0; i < 14; i++) { const mid = (lo + hi) / 2; if (lumaOf(rgbAt(mid, c, h)) < y) lo = mid; else hi = mid; }
    if (cache.size > 6000) cache.clear();
    cache.set(key, toHex(rgbAt((lo + hi) / 2, c, h)));
  }
  return cache.get(key);
}
export const toHex = rgb => '#' + rgb.map(v => Math.round(clamp(v) * 255).toString(16).padStart(2, '0')).join('');
export const fromHex = hex => {
  const s = hex.replace('#', ''), f = s.length === 3 ? [...s].map(c => c + c).join('') : s;
  return [0, 2, 4].map(i => parseInt(f.slice(i, i + 2), 16) / 255);
};
export function hexToLch(hex) {
  const [r, g, b] = fromHex(hex).map(degamma);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459945 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, Math.hypot(A, B), (Math.atan2(B, A) * 180 / Math.PI + 360) % 360];
}
export const mix = (a, b, t) => { const p = fromHex(a), q = fromHex(b); return toHex(p.map((v, i) => lerp(v, q[i], t))); };

// ── 形狀（回傳 path 的 d 字串）────────────────────────────────
// 全部都是順時針：不同形狀疊在同一條 path 裡才不會互相挖洞
export const circle = (x, y, r) => {
  const d = R(r) * 2;
  return `M${R(x) - R(r)} ${R(y)}a${R(r)} ${R(r)} 0 1 1 ${d} 0a${R(r)} ${R(r)} 0 1 1 ${-d} 0z`;
};
export const poly = pts => 'M' + pts.map(([x, y]) => `${R(x)} ${R(y)}`).join('L') + 'z';
export const line = pts => 'M' + pts.map(([x, y]) => `${R(x)} ${R(y)}`).join('L');

// 圓角矩形，四個角可以各給各的半徑（左上、右上、右下、左下）
export function rect(x, y, w, h, r = 0) {
  const [a, b, c, d] = Array.isArray(r) ? r : [r, r, r, r];
  const arc = (rad, dx, dy) => (rad ? `a${R(rad)} ${R(rad)} 0 0 1 ${R(dx)} ${R(dy)}` : '');
  return `M${R(x + a)} ${R(y)}h${R(w - a - b)}${arc(b, b, b)}v${R(h - b - c)}${arc(c, -c, c)}h${-R(w - c - d)}${arc(d, -d, -d)}v${-R(h - d - a)}${arc(a, a, -a)}z`;
}
export function capsule(x1, y1, x2, y2, r) {
  const len = Math.hypot(x2 - x1, y2 - y1);
  if (len < 0.01) return circle(x1, y1, r);
  const nx = -(y2 - y1) / len * r, ny = (x2 - x1) / len * r;
  return `M${R(x1 + nx)} ${R(y1 + ny)}A${R(r)} ${R(r)} 0 0 1 ${R(x1 - nx)} ${R(y1 - ny)}L${R(x2 - nx)} ${R(y2 - ny)}A${R(r)} ${R(r)} 0 0 1 ${R(x2 + nx)} ${R(y2 + ny)}z`;
}
// 極座標曲線：花邊、花朵、波浪圈
export function polar(x, y, radius, steps = 48, spin = 0) {
  const pts = [];
  for (let i = 0; i < steps; i++) { const a = (i / steps) * Math.PI * 2; const r = radius(a); pts.push([x + Math.cos(a + spin) * r, y + Math.sin(a + spin) * r]); }
  return smooth(pts);
}
// 四角星：k 越小腰越細
export function sparkle(x, y, r, k = 0.3, spin = 0, points = 4) {
  let d = '';
  for (let i = 0; i < points; i++) {
    const a = spin + (i / points) * Math.PI * 2 - Math.PI / 2, b = a + Math.PI * 2 / points, m = (a + b) / 2;
    const p = [x + Math.cos(a) * r, y + Math.sin(a) * r], q = [x + Math.cos(b) * r, y + Math.sin(b) * r];
    if (!i) d = `M${R(p[0])} ${R(p[1])}`;
    d += `Q${R(x + Math.cos(m) * r * k)} ${R(y + Math.sin(m) * r * k)} ${R(q[0])} ${R(q[1])}`;
  }
  return d + 'z';
}
// 一片花瓣／葉子：從 (x,y) 往角度 a 長出去
export function petal(x, y, a, len, wide) {
  const ex = x + Math.cos(a) * len, ey = y + Math.sin(a) * len;
  const nx = -Math.sin(a) * wide, ny = Math.cos(a) * wide, mx = (x + ex) / 2, my = (y + ey) / 2;
  return `M${R(x)} ${R(y)}Q${R(mx + nx)} ${R(my + ny)} ${R(ex)} ${R(ey)}Q${R(mx - nx)} ${R(my - ny)} ${R(x)} ${R(y)}z`;
}
// 折線 → 圓滑封閉曲線（二次 B-spline），用相對整數座標省空間
export function smooth(pts) {
  const n = pts.length;
  if (n < 3) return '';
  const X = pts.map(p => R(p[0])), Y = pts.map(p => R(p[1]));
  let px = Math.round((X[n - 1] + X[0]) / 2), py = Math.round((Y[n - 1] + Y[0]) / 2), d = `M${px} ${py}`;
  const num = v => (v < 0 ? `${v}` : ` ${v}`);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, ex = Math.round((X[i] + X[j]) / 2), ey = Math.round((Y[i] + Y[j]) / 2);
    d += `q${X[i] - px}${num(Y[i] - py)}${num(ex - px)}${num(ey - py)}`;
    px = ex; py = ey;
  }
  return d + 'z';
}

// ── 等高線（marching squares）──────────────────────────────────
// f：W×H 的高度圖；回傳一圈一圈的封閉折線，單位 = 取樣點
export function isolines(f, W, H, level) {
  const next = new Map(), at = new Map();
  const V = (x, y) => (x < 0 || y < 0 || x >= W || y >= H ? -1e6 : f[y * W + x]);
  const edge = (x, y, down) => ((y + 1) * (W + 2) + x + 1) * 2 + (down ? 1 : 0);
  const cross = (x, y, down) => {
    const id = edge(x, y, down);
    if (!at.has(id)) {
      const a = V(x, y), b = down ? V(x, y + 1) : V(x + 1, y);
      const t = a < -1e5 ? 1 : b < -1e5 ? 0 : (level - a) / (b - a);
      at.set(id, down ? [x, y + t] : [x + t, y]);
    }
    return id;
  };
  for (let y = -1; y < H; y++) for (let x = -1; x < W; x++) {
    const a = V(x, y) > level, b = V(x + 1, y) > level, c = V(x + 1, y + 1) > level, d = V(x, y + 1) > level;
    const code = a | (b << 1) | (c << 2) | (d << 3);
    if (!code || code === 15) continue;
    const T = () => cross(x, y, 0), B = () => cross(x, y + 1, 0), Lf = () => cross(x, y, 1), Rt = () => cross(x + 1, y, 1);
    const go = (p, q) => next.set(p, q);
    switch (code) {
      case 1: go(Lf(), T()); break;
      case 2: go(T(), Rt()); break;
      case 3: go(Lf(), Rt()); break;
      case 4: go(Rt(), B()); break;
      case 6: go(T(), B()); break;
      case 7: go(Lf(), B()); break;
      case 8: go(B(), Lf()); break;
      case 9: go(B(), T()); break;
      case 11: go(B(), Rt()); break;
      case 12: go(Rt(), Lf()); break;
      case 13: go(Rt(), T()); break;
      case 14: go(T(), Lf()); break;
      default: {
        const mid = (V(x, y) + V(x + 1, y) + V(x, y + 1) + V(x + 1, y + 1)) / 4 > level;
        if (code === 5) { if (mid) { go(Lf(), B()); go(Rt(), T()); } else { go(Lf(), T()); go(Rt(), B()); } }
        else if (mid) { go(T(), Lf()); go(B(), Rt()); } else { go(T(), Rt()); go(B(), Lf()); }
      }
    }
  }
  const loops = [];
  while (next.size) {
    const [start] = next.keys(), loop = [];
    for (let id = start; next.has(id);) { loop.push(at.get(id)); const to = next.get(id); next.delete(id); id = to; }
    if (loop.length > 3) loops.push(loop);
  }
  return loops;
}

// 沿著折線等距重新取點，讓曲線均勻、檔案變小
export function resample(loop, step) {
  let total = 0;
  const n = loop.length, seg = [];
  for (let i = 0; i < n; i++) { const a = loop[i], b = loop[(i + 1) % n], d = Math.hypot(b[0] - a[0], b[1] - a[1]); seg.push(d); total += d; }
  const count = Math.max(6, Math.round(total / step)), gap = total / count, out = [];
  let i = 0, left = 0;
  for (let k = 0; k < count; k++) {
    const target = k * gap;
    while (i < n - 1 && left + seg[i] < target) left += seg[i++];
    const t = seg[i] ? (target - left) / seg[i] : 0, a = loop[i], b = loop[(i + 1) % n];
    out.push([lerp(a[0], b[0], t), lerp(a[1], b[1], t)]);
  }
  return out;
}

// 高斯模糊（分離式），邊界外當成 0
export function blur(src, W, H, sigma) {
  const r = Math.ceil(sigma * 3), k = [];
  let sum = 0;
  for (let i = -r; i <= r; i++) { const v = Math.exp(-(i * i) / (2 * sigma * sigma)); k.push(v); sum += v; }
  const tmp = new Float32Array(W * H), out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let s = 0;
    for (let i = -r; i <= r; i++) if (x + i >= 0 && x + i < W) s += src[y * W + x + i] * k[i + r];
    tmp[y * W + x] = s / sum;
  }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let s = 0;
    for (let i = -r; i <= r; i++) if (y + i >= 0 && y + i < H) s += tmp[(y + i) * W + x] * k[i + r];
    out[y * W + x] = s / sum;
  }
  return out;
}

// ── 圖層：同色的形狀併成一條 path ─────────────────────────────
export class Layer {
  constructor(attr = '') { this.attr = attr; this.map = new Map(); }
  put(key, d) { if (d) { if (!this.map.has(key)) this.map.set(key, []); this.map.get(key).push(d); } return this; }
  add(color, d) { return this.put(`fill="${color}"`, d); }
  // 挖洞用（內外圈反向或重疊處變空）
  hole(color, d) { return this.put(`fill="${color}" fill-rule="evenodd"`, d); }
  stroke(color, width, d) { return this.put(`fill="none" stroke="${color}" stroke-width="${R(width)}" stroke-linecap="round" stroke-linejoin="round"`, d); }
  toString() {
    let s = '';
    for (const [key, d] of this.map) s += `<path ${key} d="${d.join('')}"/>`;
    return this.attr ? `<g ${this.attr}>${s}</g>` : s;
  }
}
