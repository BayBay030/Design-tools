// ─────────────────────────────────────────────────────────────
// 造型
//
// 每個造型有兩件事：
//   plan(s)  先許願：想在哪裡長出大花、大怪獸、大星星（交給編碼核心去湊）
//   draw(s)  把算好的深淺格子畫成圖
// 旗標：ground 底是深色的（夜空）、full 整面鋪滿、thin 圖案細碎，照片上色時要墊底（數字 = 底比圖案淺多少）
//
// 守住的底線只有一條：每一格的「正中央」明暗要對。
// 中央以外的地方、還有所有的色相，都是自由發揮的空間。
// ─────────────────────────────────────────────────────────────
import {
  U, lerp, clamp, circle, rect, poly, line, capsule, polar, sparkle, petal, smooth,
  isolines, resample, blur, toHex, Layer,
} from './draw.js';
import { relight } from './art.js';
import { KIND } from './qr.js';

const TAU = Math.PI * 2;

// ── 共用：許願 ───────────────────────────────────────────────
// 隨機撒大圖案。halo = 圖案外圍一圈指定成相反色；mix = 有幾成改撒淺色的大塊
// 深淺要大致各半：一片太黑的話，沒對焦時細小的淺色縫隙會被吃掉
function scatter(s, shapes, { v: main = 1, halo = true, mix = 0, tries = 900 } = {}) {
  const taken = new Map(), out = [];
  const lo = -s.pad, span = s.n + s.pad * 2, key = (x, y) => y * 4096 + x;
  for (let i = 0; i < tries; i++) {
    const shape = shapes[Math.min(shapes.length - 1, Math.floor(s.rand() ** 1.4 * shapes.length))], v = mix && s.rand() < mix ? 1 - main : main;
    const ox = lo + s.rand.int(span), oy = lo + s.rand.int(span);
    if (s.mirror && ox < oy) continue;
    const cells = shape.map(([a, b]) => [ox + a, oy + b]);
    if (s.mirror && cells.some(([x, y]) => x <= y)) {
      // 跨在鏡像軸上：圖案自己要對稱才行
      if (ox !== oy || !shape.every(([a, b]) => shape.some(([c, d]) => c === b && d === a))) continue;
    }
    if (!cells.every(([x, y]) => s.free(x, y) && !taken.has(key(x, y)))) continue;
    const ring = [];
    if (halo) for (const [x, y] of cells) for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const c = [x + dx, y + dy];
      if (!cells.some(q => q[0] === c[0] && q[1] === c[1])) ring.push(c);
    }
    if (ring.some(([x, y]) => taken.get(key(x, y)) === v)) continue;
    for (const [x, y] of cells) { taken.set(key(x, y), v); out.push({ x, y, v }); }
    for (const [x, y] of ring) if (s.free(x, y) && !taken.has(key(x, y))) { taken.set(key(x, y), 1 - v); out.push({ x, y, v: 1 - v }); }
  }
  return out;
}
const block = (w, h) => { const c = []; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) c.push([x, y]); return c; };

// 斑馬紋一樣的流動紋路：同一種波長、很多方向的波疊在一起
function currents(s, wave) {
  const waves = Array.from({ length: 14 }, () => { const a = s.rand() * TAU; return [Math.cos(a) * TAU / wave, Math.sin(a) * TAU / wave, s.rand() * TAU]; });
  const at = (x, y) => waves.reduce((sum, [kx, ky, p]) => sum + Math.cos(kx * x + ky * y + p), 0);
  const out = [];
  each(s, 0, (x, y, i, j) => {
    if (!s.free(i, j) || (s.mirror && i < j)) return;
    const f = s.mirror ? (at(x, y) + at(y, x)) / 1.4 : at(x, y);
    out.push({ x: i, y: j, v: f > 0 ? 1 : 0, f: Math.abs(f) });
  });
  return out.sort((a, b) => b.f - a.f);
}

// ── 共用：把同色格子打包成大塊（3×3、2×2、長條……），剩下的單格 ──
function pack(s, v, sizes, skip = s.special) {
  const used = new Set(), out = [], key = (x, y) => (y + s.pad) * s.G + x + s.pad;
  const fits = (x, y, w, h) => {
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++)
      if (s.get(x + i, y + j) !== v || skip(x + i, y + j) || used.has(key(x + i, y + j))) return false;
    return true;
  };
  const take = (x, y, w, h) => { for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) used.add(key(x + i, y + j)); out.push({ x, y, w, h, cx: x + w / 2, cy: y + h / 2 }); };
  const spots = [];
  for (let y = -s.pad; y < s.n + s.pad; y++) for (let x = -s.pad; x < s.n + s.pad; x++) if (s.get(x, y) === v && !skip(x, y)) spots.push([x, y]);
  spots.sort((a, b) => s.rnd(a[0], a[1], 71) - s.rnd(b[0], b[1], 71));
  for (const [w, h] of [...sizes, [1, 1]]) for (const [x, y] of spots) {
    if (!fits(x, y, w, h)) continue;
    if (s.mirror && !(x === y && w === h)) {
      const apart = x >= y + h || y >= x + w;
      if (w * h > 1 && (!apart || !fits(y, x, h, w))) continue;
      take(x, y, w, h);
      if (fits(y, x, h, w)) take(y, x, h, w);
    } else take(x, y, w, h);
  }
  return out;
}

// ── 共用：相連的格子編成一群 ─────────────────────────────────
// 照片上色時，顏色差太多的不算同一群，也不讓一群長太大，照片的輪廓才留得住
function groups(s, v = 1) {
  const seen = new Set(), out = [];
  const alike = (x, y, X, Y) => { if (!s.photo) return true; const p = s.grid.at(x, y), q = s.grid.at(X, Y); return !p || !q || Math.hypot(p.rgb[0] - q.rgb[0], p.rgb[1] - q.rgb[1], p.rgb[2] - q.rgb[2]) < 0.17; };
  for (let y = -s.pad; y < s.n + s.pad; y++) for (let x = -s.pad; x < s.n + s.pad; x++) {
    if (s.get(x, y) !== v || s.special(x, y) || seen.has(y * 4096 + x)) continue;
    const list = [], stack = [[x, y]];
    seen.add(y * 4096 + x);
    while (stack.length) {
      const [cx, cy] = stack.pop();
      list.push([cx, cy]);
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const X = cx + dx, Y = cy + dy, k = Y * 4096 + X;
        if (s.get(X, Y) === v && !s.special(X, Y) && !seen.has(k) && alike(cx, cy, X, Y) && !(s.photo && list.length + stack.length > 9)) { seen.add(k); stack.push([X, Y]); }
      }
    }
    out.push(list);
  }
  return out;
}

// 一群格子 → 圓滾滾的輪廓
function blob(cells, { sigma = 0.36, level = 0.47, k = 8, step = 0.3 } = {}) {
  const xs = cells.map(c => c[0]), ys = cells.map(c => c[1]);
  const x0 = Math.min(...xs) - 1.5, y0 = Math.min(...ys) - 1.5, W = Math.ceil((Math.max(...xs) + 2.5 - x0) * k), H = Math.ceil((Math.max(...ys) + 2.5 - y0) * k);
  const f = new Float32Array(W * H);
  for (const [x, y] of cells) for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) f[(Math.round((y - y0) * k) + j) * W + Math.round((x - x0) * k) + i] = 1;
  const g = blur(f, W, H, sigma * k);
  return isolines(g, W, H, level).map(l => smooth(resample(l.map(([a, b]) => [(a + 0.5) / k + x0, (b + 0.5) / k + y0]), step))).join('');
}

// 整張圖的高度場
function field(s, sigma, k = 7, edge = 1.5) {
  const x0 = -s.pad - edge, W = Math.ceil((s.G + edge * 2) * k), f = new Float32Array(W * W);
  for (let y = -s.pad; y < s.n + s.pad; y++) for (let x = -s.pad; x < s.n + s.pad; x++) {
    if (s.get(x, y) !== 1) continue;
    const oy = Math.round((y - x0) * k), ox = Math.round((x - x0) * k);
    for (let j = 0; j < k; j++) f.fill(1, (oy + j) * W + ox, (oy + j) * W + ox + k);
  }
  const g = blur(f, W, W, sigma * k);
  // 單獨一格融太多會消失：中央不夠深／不夠淺的，補一顆小水珠回來
  const need = 0.17, r = Math.ceil(k * 0.8);
  for (let y = -s.pad; y < s.n + s.pad; y++) for (let x = -s.pad; x < s.n + s.pad; x++) {
    const v = s.get(x, y);
    if (v < 0) continue;
    const cx = (x + 0.5 - x0) * k - 0.5, cy = (y + 0.5 - x0) * k - 0.5, now = g[Math.round(cy) * W + Math.round(cx)], lack = v ? 0.5 + need - now : now - (0.5 - need);
    if (lack <= 0) continue;
    for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
      const X = Math.round(cx) + i, Y = Math.round(cy) + j, d = ((X - cx) ** 2 + (Y - cy) ** 2) / (k * k);
      g[Y * W + X] += (v ? lack : -lack) * Math.exp(-d / (2 * 0.27 * 0.27));
    }
  }
  return (level, step = 0.32) => isolines(g, W, W, level).map(l => smooth(resample(l.map(([a, b]) => [(a + 0.5) / k + x0, (b + 0.5) / k + x0]), step))).join('');
}

// 圓角方形（超橢圓）：p = 2 是圓，越大越方
const squircle = (x, y, r, p = 3, wob = 0, phase = 0) =>
  polar(x, y, a => r / (Math.abs(Math.cos(a)) ** p + Math.abs(Math.sin(a)) ** p) ** (1 / p) * (1 + wob * Math.sin(5 * a + phase)), 40);

const each = (s, v, fn) => {
  for (let y = -s.pad; y < s.n + s.pad; y++) for (let x = -s.pad; x < s.n + s.pad; x++) if (s.get(x, y) === v && !s.special(x, y)) fn(x + 0.5, y + 0.5, x, y);
};
const linear = (id, x1, y1, x2, y2, stops) =>
  `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${Math.round(x1 * U)}" y1="${Math.round(y1 * U)}" x2="${Math.round(x2 * U)}" y2="${Math.round(y2 * U)}">${stops.map((c, i) => `<stop offset="${(i / Math.max(1, stops.length - 1)).toFixed(3)}" stop-color="${c}"/>`).join('')}</linearGradient>`;
// 沿螢幕方向的漸層（外框有轉的話自動轉回來）
function sweep(s, id, colors, dx = 0.4, dy = 1) {
  const c = s.n / 2, r = s.n / 2 + s.pad * 0.8, [x, y] = s.turnTo(dx, dy), l = Math.hypot(dx, dy);
  return linear(id, c - x / l * r, c - y / l * r, c + x / l * r, c + y / l * r, colors);
}

// ═════════════════════════════════════════════════════════════
export const STYLES = [

  // ── 史萊姆：每一群格子都是一隻有眼睛的小怪獸 ────────────────
  {
    id: 'slime', name: '史萊姆', palette: 'taxi', frame: 'square', min: 4,
    plan: s => scatter(s, [block(2, 2), block(2, 2), block(3, 2), block(2, 3), [[0, 0], [1, 0], [0, 1], [1, 1], [0, 2]], [[0, 0], [1, 0], [2, 0], [1, 1]], block(3, 3)]),
    draw(s) {
      const body = new Layer(), face = new Layer(), ink = new Layer(), { pal, t } = s;
      const sclera = s.photo ? pal.white : pal.light;   // 眼白就是底色，維持只有兩色
      const level = lerp(0.42, 0.47, t), sigma = lerp(0.34, 0.38, t);
      const see = (x, y, gapX, r, look, mood) => {
        for (const side of [-1, 1]) {
          const [ax, ay] = s.turnTo(side * gapX, 0), [lx, ly] = s.turnTo(look[0] * r * 0.38, look[1] * r * 0.38);
          face.add(sclera, circle(x + ax, y + ay, r));
          ink.add(pal.shade(mood, -0.16), circle(x + ax + lx, y + ay + ly, r * 0.56));
        }
      };
      for (const g of groups(s)) {
        const [kx, ky] = g.reduce((a, b) => (s.rnd(b[0], b[1], 3) > s.rnd(a[0], a[1], 3) ? b : a));
        const mood = s.hue(kx, ky, Math.floor(s.rnd(kx, ky, 5) * pal.count));
        body.add(pal.dark(mood), blob(g, { sigma, level }));
        // 臉：找得到 2×2 就放中間，不然放在最上面那格
        const own = new Set(g.map(c => c.join())), quads = g.filter(([x, y]) => own.has([x + 1, y].join()) && own.has([x, y + 1].join()) && own.has([x + 1, y + 1].join()));
        const up = ([x, y]) => { const [ux, uy] = s.turnTo(0, -1); return x * ux + y * uy; };
        const look = [s.rnd(kx, ky, 8) * 1.6 - 0.8, s.rnd(kx, ky, 9) * 1.4 - 0.5];
        if (quads.length) {
          const [x, y] = quads.reduce((a, b) => (up(b) > up(a) ? b : a)), cx = x + 1, cy = y + 1;
          see(cx, cy, 0.3, lerp(0.23, 0.27, t), look, mood);
        } else {
          const [x, y] = g.reduce((a, b) => (up(b) > up(a) ? b : a));
          const [ux, uy] = s.turnTo(0, -0.15); see(x + 0.5 + ux, y + 0.5 + uy, 0.155, 0.105, look, mood);
        }
      }
      // 三顆定位眼：真的畫成眼睛
      s.eyes.forEach(([x, y], i) => {
        const [lx, ly] = [s.n / 2 - x, s.n / 2 - y].map(v => Math.sign(v) * lerp(0.04, 0.16, t));
        const c = s.hue(x, y, i);
        body.hole(pal.dark(c), squircle(x, y, 3.5, 3, 0.008, i) + squircle(x, y, 2.5, 3));
        body.add(pal.shade(c + 1, -0.04), squircle(x + lx, y + ly, 1.52, 3));
        const [hx, hy] = s.turnTo(-0.68, -0.76), [mx, my] = s.turnTo(0.7, 0.72);
        face.add(sclera, circle(x + hx, y + hy, 0.36) + circle(x + mx, y + my, 0.15));
      });
      for (const [x, y] of s.aligns) {
        body.hole(pal.dark(s.hue(x, y, 1)), squircle(x + 0.5, y + 0.5, 2.5, 3) + squircle(x + 0.5, y + 0.5, 1.5, 2.6));
        body.add(pal.dark(s.hue(x, y, 2)), circle(x + 0.5, y + 0.5, 0.62));
      }
      return { body: body + face + ink };
    },
  },

  // ── 花園：大花、小花、葉子，中間的空地也長滿淡色的草 ────────
  {
    id: 'garden', name: '花園', palette: 'paper', frame: 'heart', min: 5, thin: 0.11,
    plan: s => scatter(s, [block(2, 2), block(3, 3), block(2, 2)], { halo: false, mix: 0.3, tries: 700 }),
    draw(s) {
      const under = new Layer(), leaf = new Layer(), bloom = new Layer(), core = new Layer(), { pal, t } = s;
      // 大花微微帶方：正圓的花會蓋不到角落那格，沒對焦時就被讀成淺色
      const full = lerp(1.06, 0.93, t), square = a => 1 / (Math.abs(Math.cos(a)) ** 2.6 + Math.abs(Math.sin(a)) ** 2.6) ** (1 / 2.6);
      const pickBloom = (x, y) => s.hue(x, y, 1);   // 單格的花葉：保守時飽滿，越大膽越纖細
      each(s, 0, (x, y, i, j) => {
        const r = s.rnd(i, j, 31), a = s.rnd(i, j, 32) * TAU;
        if (r < 0.42) under.add(pal.tint(s.hue(i, j, 0), 0.04), petal(x - Math.cos(a) * 0.42, y - Math.sin(a) * 0.42, a, 0.84, 0.3));
        else if (r < 0.6) under.add(pal.tint(s.hue(i, j, 1), 0.04), circle(x, y, 0.14) + circle(x + 0.25, y - 0.2, 0.09) + circle(x - 0.2, y + 0.22, 0.09));
      });
      for (const b of pack(s, 1, [[3, 3], [2, 2], [1, 2], [2, 1]])) {
        const { cx: x, cy: y, w, h } = b, r = s.rnd(b.x, b.y, 22), spin = s.rnd(b.x, b.y, 23) * TAU, c = pickBloom(b.x, b.y), g = s.hue(b.x, b.y, 0);
        if (w === 3 && h === 3) {
          const turn = Math.floor(r * 2) * TAU / 16;
          bloom.add(pal.dark(c), polar(x, y, a => 1.42 * square(a) + 0.2 * Math.cos(8 * a), 64, 0));
          core.add(pal.shade(c, 0.1), polar(x, y, a => 0.98 + 0.16 * Math.cos(8 * a), 48, turn + TAU / 16));
          core.add(pal.shade(c, -0.08), circle(x, y, 0.56));
          for (let k = 0; k < 8; k++) core.add(pal.tint(1, 0.02), circle(x + Math.cos(k / 8 * TAU) * 0.42, y + Math.sin(k / 8 * TAU) * 0.42, 0.075));
        } else if (w === 2 && h === 2) {
          bloom.add(pal.dark(c), polar(x, y, a => 0.95 * square(a + spin) + 0.13 * Math.cos(5 * a), 50, spin));
          for (let k = 0; k < 5; k++) { const a = spin + (k + 0.5) / 5 * TAU; core.add(pal.shade(c, -0.09), petal(x, y, a, 0.86, 0.05)); }
          core.add(pal.tint(1, 0.02), circle(x, y, 0.27));
          core.add(pal.shade(c, 0.05), circle(x, y, 0.1));
        } else if (w + h === 3) {
          const a = w === 2 ? 0 : TAU / 4, dir = r < 0.5 ? 0 : TAU / 2, bend = (s.rnd(b.x, b.y, 24) - 0.5) * 0.3;
          const X = x - Math.cos(a + dir) * 0.98, Y = y - Math.sin(a + dir) * 0.98;
          leaf.add(pal.dark(g), petal(X, Y, a + dir + bend * 0.2, 1.96, 0.92));
          core.add(pal.shade(g, 0.14), petal(X, Y, a + dir + bend * 0.2, 1.7, 0.06));
        } else if (r < 0.34) {
          bloom.add(pal.dark(c), polar(x, y, a => (0.43 + 0.09 * Math.cos(5 * a)) * full, 30, spin));
        } else if (r < 0.8) {
          const a = spin, l = 1.28 * full;
          leaf.add(pal.dark(g), petal(x - Math.cos(a) * l / 2, y - Math.sin(a) * l / 2, a, l, 0.78 * full));
        } else {
          bloom.add(pal.dark(c), circle(x, y, 0.4 * full));
          core.add(pal.shade(c, 0.2), circle(x - 0.13, y - 0.14, 0.09));
        }
      }
      s.eyes.forEach(([x, y], i) => {
        const c = s.hue(x, y, 1), g = s.hue(x + 3, y, 0);
        leaf.hole(pal.dark(g), polar(x, y, a => 3.42 + 0.14 * Math.cos(16 * a), 128) + circle(x, y, 2.5));
        for (let k = 0; k < 16; k++) { const a = (k + 0.5) / 16 * TAU; core.add(pal.shade(g, 0.13), petal(x + Math.cos(a) * 2.7, y + Math.sin(a) * 2.7, a + 0.5, 0.6, 0.16)); }
        bloom.add(pal.dark(c), polar(x, y, a => 1.48 + 0.1 * Math.cos(8 * a), 64));
        core.add(pal.shade(c, 0.1), polar(x, y, a => 0.95 + 0.14 * Math.cos(8 * a), 48, TAU / 16));
        core.add(pal.shade(c, -0.08), circle(x, y, 0.52));
        // 花蕊要避開十字線和對角線：掃描器沿著這八條線檢查眼睛中央是不是一整塊深色
        for (let k = 0; k < 8; k++) core.add(pal.tint(1, 0.02), circle(x + Math.cos((k + 0.5) / 8 * TAU) * 0.4, y + Math.sin((k + 0.5) / 8 * TAU) * 0.4, 0.07));
      });
      for (const [ax, ay] of s.aligns) {
        const x = ax + 0.5, y = ay + 0.5;
        leaf.hole(pal.dark(s.hue(x, y, 0)), polar(x, y, a => 2.38 + 0.14 * Math.cos(12 * a), 96) + circle(x, y, 1.5));
        bloom.add(pal.dark(s.hue(x, y, 1)), polar(x, y, a => 0.6 + 0.1 * Math.cos(6 * a), 36));
      }
      return { body: under + leaf + bloom + core };
    },
  },

  // ── 夜空：深色格子就是夜晚本身，畫出來的是淺色格子（星星）────
  {
    id: 'night', name: '夜空', palette: 'moon', frame: 'circle', min: 5, ground: true, thin: 0.09,
    plan(s) {
      // 先放幾顆大星星和月亮，剩下的自由度全部拿去把天空變乾淨
      const big = scatter(s, [block(2, 2), block(3, 3), block(2, 2)], { v: 0, halo: true, tries: Math.round(s.G * s.G / 26) }), rest = [];
      each(s, 0, (x, y, i, j) => { if (s.free(i, j) && !(s.mirror && i < j)) rest.push({ x: i, y: j, v: 1 }); });
      s.rand.shuffle(rest);
      const keep = rest.filter(c => s.inQR(c.x, c.y) || s.rnd(c.x, c.y, 45) < 0.82);
      return big.concat(keep, rest.filter(c => !s.inQR(c.x, c.y) && s.rnd(c.x, c.y, 45) >= 0.82).map(c => ({ ...c, v: 0 })));
    },
    draw(s) {
      const { pal, t, n } = s, star = new Layer(), glow = new Layer(), ring = new Layer();
      const sky = s.outline([2.6, 2.6, 1.6, 2.6]);
      const hue = (x, y) => s.hue(x, y, s.rnd(x, y, 41) < 0.62 ? 0 : 1 + Math.floor(s.rnd(x, y, 42) * (pal.tints - 1)));
      // 眼睛旁邊那一圈由光圈負責，不畫星星
      const hush = (x, y) => s.special(x, y) || s.kind(x, y) === KIND.GAP || (!s.inQR(x, y) && s.nearEye(x, y));
      for (const b of pack(s, 0, [[3, 3], [2, 2]], hush)) {
        const { cx: x, cy: y, w } = b, r = s.rnd(b.x, b.y, 43), c = pal.tint(hue(b.x, b.y), 0);
        if (w === 3) {
          if (r < 0.4) {
            star.add(c, circle(x, y, 1.42));
            glow.add(pal.tint(hue(b.x, b.y), 0.1), circle(x - 0.5, y - 0.45, 0.24) + circle(x + 0.55, y + 0.1, 0.17) + circle(x - 0.1, y + 0.72, 0.2) + circle(x + 0.35, y - 0.75, 0.11));
          } else star.add(c, circle(x, y, 1.02) + sparkle(x, y, 1.95, 0.5, s.spin) + sparkle(x, y, 1.6, 0.56, s.spin + TAU / 8));
        } else if (w === 2) star.add(c, sparkle(x, y, 1.42, 0.66, s.spin) + circle(x, y, 0.86));
        else if (r < 0.55) star.add(c, sparkle(x, y, lerp(0.74, 0.66, t), lerp(0.48, 0.38, t), s.spin));
        else star.add(c, circle(x, y, lerp(0.34, 0.27, t) * (0.9 + r * 0.25)));
      }
      // 月亮：定位眼的淺色圈；外面再一道細圈當隔離帶
      s.eyes.forEach(([x, y]) => {
        const c = s.hue(x, y, 0);
        ring.hole(pal.tint(c, 0), circle(x, y, 2.5) + circle(x, y, 1.5));
        ring.hole(pal.tint(c, 0), circle(x, y, 4.05) + circle(x, y, 3.5));
        glow.add(pal.shade(c + 1, 0.12), circle(x, y, 1.12));
        const [qx, qy] = s.turnTo(0.32, 0.3);
        glow.add(pal.shade(c + 1, 0.02), circle(x + qx, y + qy, 0.92));
      });
      for (const [ax, ay] of s.aligns) ring.hole(pal.tint(1, 0), circle(ax + 0.5, ay + 0.5, 1.5) + circle(ax + 0.5, ay + 0.5, 0.55));
      return { defs: sweep(s, 'sky', pal.sweep, 0.5, 1), body: (s.photo ? '' : `<path fill="url(#sky)" d="${sky}"/>`) + star + ring + glow };
    },
  },

  // ── 瑪瑙：一圈一圈的等高線，明暗只在格子邊界那一圈跳一次 ────
  {
    id: 'agate', name: '瑪瑙', palette: 'teal', frame: 'square', min: 6,
    plan: s => currents(s, 5.2),
    draw(s) {
      const { pal, t } = s, at = field(s, lerp(0.34, 0.62, t ** 1.3)), haze = lerp(0.5, 1, t), out = new Layer();   // 越大膽，融得越開、暈得越濃
      const pale = [0.1, 0.19, 0.28, 0.37], deep = [0.5, 0.64, 0.78, 0.9];
      if (s.photo) {
        // 照片上色：深色區塊挖成一扇窗，裡面透出壓暗的照片，等高線改用疊影
        const veil = [...pale.map((l, i) => `<path fill="#000" fill-opacity="${[0.02, 0.03, 0.03, 0.04][i]}" fill-rule="evenodd" d="${at(l)}"/>`)].join('');
        const glaze = deep.slice(1).map((l, i) => `<path fill="${i % 2 ? '#000' : '#fff'}" fill-opacity="${i % 2 ? 0.16 : 0.06}" fill-rule="evenodd" d="${at(l)}"/>`).join('');
        return { defs: `<clipPath id="pool"><path clip-rule="evenodd" d="${at(0.5)}"/></clipPath>`, body: `${veil}<g clip-path="url(#pool)">${s.picture('deep')}</g>${glaze}` };
      }
      pale.forEach((l, i) => out.hole(pal.tint(i, lerp(0.03, 0.13, i / 3) * haze), at(l)));
      deep.forEach((l, i) => out.hole(pal.shade(i, [0.02, -0.03, 0.05, -0.07][i]), at(l)));
      return { body: String(out) };
    },
  },

  // ── 積木城：每格深色是一棟樓，屋頂深、牆面淺，掃描器只看到屋頂 ──
  {
    id: 'blocks', name: '積木城', palette: 'brick', frame: 'diamond', min: 4,
    plan: s => scatter(s, [block(2, 2), block(3, 2), block(2, 3), block(3, 3), block(4, 1), block(1, 4)]),
    draw(s) {
      const { pal, t } = s, h = lerp(0.6, 0.86, t), [dx, dy] = s.turnTo(0, h);
      const list = [], ground = new Layer();
      const add = (x, y, w, hh, c, kind) => list.push({ x, y, w, h: hh, c, kind, z: (x + w / 2) * dx + (y + hh / 2) * dy });
      for (const g of groups(s)) {
        const [kx, ky] = g.reduce((a, b) => (s.rnd(b[0], b[1], 3) > s.rnd(a[0], a[1], 3) ? b : a)), c = Math.floor(s.rnd(kx, ky, 5) * pal.count);
        for (const [x, y] of g) add(x, y, 1, 1, s.hue(x, y, c), 0);
      }
      s.eyes.forEach(([ex, ey], i) => {
        const X = ex - 3.5, Y = ey - 3.5;
        for (let k = 0; k < 7; k++) for (let j = 0; j < 7; j++) if (k === 0 || j === 0 || k === 6 || j === 6) add(X + k, Y + j, 1, 1, s.hue(X + k, Y + j, i), 1);
        for (let k = 0; k < 3; k++) for (let j = 0; j < 3; j++) add(X + 2 + k, Y + 2 + j, 1, 1, s.hue(X + 2 + k, Y + 2 + j, i + 1), 2);
      });
      for (const [ax, ay] of s.aligns) for (let k = -2; k <= 2; k++) for (let j = -2; j <= 2; j++) if (Math.max(Math.abs(k), Math.abs(j)) !== 1) add(ax + k, ay + j, 1, 1, s.hue(ax + k, ay + j, 2), 1);
      each(s, 0, (x, y, i, j) => { if (s.rnd(i, j, 51) < 0.16) ground.add(pal.tint(s.hue(i, j, 1), 0.05), circle(x, y, 0.2)); });
      list.sort((a, b) => a.z - b.z);
      let body = '';
      const solid = new Set(list.map(b => `${b.x},${b.y}`));
      for (const b of list) {
        const { x, y, c } = b, L = new Layer();
        // 看得到的牆：往螢幕下方拉出去的那幾面
        const wall = (x1, y1, x2, y2, nx, ny, k) => {
          if (nx * dx + ny * dy <= 0.01 || solid.has(`${x + nx},${y + ny}`)) return;
          L.add(pal.wall(c, k), poly([[x1, y1], [x2, y2], [x2 + dx, y2 + dy], [x1 + dx, y1 + dy]]));
        };
        const a = 0.08, bb = 0.2;
        wall(x + 1, y, x + 1, y + 1, 1, 0, a); wall(x, y, x, y + 1, -1, 0, a);
        wall(x, y + 1, x + 1, y + 1, 0, 1, bb); wall(x, y, x + 1, y, 0, -1, bb);
        L.add(pal.dark(c), rect(x - 0.01, y - 0.01, 1.02, 1.02));
        L.add(pal.shade(c, b.kind ? 0.07 : 0.09), circle(x + 0.5, y + 0.5, 0.29));
        body += L;
      }
      return { body: ground + body };
    },
  },

  // ── 包浩斯：每格換一種幾何，2×2 的放大一號，淺色格也有淡淡的形狀 ──
  {
    id: 'bauhaus', name: '包浩斯', palette: 'forest', frame: 'square', min: 4,
    plan: s => scatter(s, [block(2, 2)], { halo: false, mix: 0.5, tries: 1500 }),
    draw(s) {
      const { pal } = s, back = new Layer(), top = new Layer(), nd = pal.count;
      const shape = (x, y, z, r) => {
        const q = Math.floor(r * 9), big = z > 1 ? 1.2 : 0.85;   // 大塊的圓角最多 1.2 格，再大就會切到角落那格的中央
        if (q < 4) return rect(x, y, z, z, [0, 1, 2, 3].map(i => (i === q ? big : 0)));
        if (q === 4) return rect(x, y, z, z, [z / 2, z / 2, 0, 0]);
        if (q === 5) return rect(x, y, z, z, [0, z / 2, z / 2, 0]);
        if (q === 6) return circle(x + z / 2, y + z / 2, z / 2);
        return rect(x, y, z, z, q === 7 ? [big, 0, big, 0] : [0, big, 0, big]);
      };
      for (const b of pack(s, 0, [[2, 2]])) {
        const r = s.rnd(b.x, b.y, 61);
        if (b.w === 2 ? r < 0.8 : r < 0.3) back.add(pal.tint(s.hue(b.x, b.y, Math.floor(s.rnd(b.x, b.y, 62) * pal.tints)), 0.06), shape(b.x, b.y, b.w, s.rnd(b.x, b.y, 63)));
      }
      for (const b of pack(s, 1, [[2, 2]])) {
        const c = s.hue(b.x, b.y, Math.floor(s.rnd(b.x, b.y, 64) * nd)), r = s.rnd(b.x, b.y, 65);
        top.add(pal.dark(c), shape(b.x, b.y, b.w, r));
        if (b.w === 2 && r > 0.75) top.add(pal.shade(c + 1, 0.06), circle(b.cx, b.cy, 0.34));
      }
      // 掃描器會檢查眼睛是不是「同心、對稱」，所以深色只用正圓；方角交給淺色層
      s.eyes.forEach(([x, y], k) => {
        const i = s.hue(x, y, k);
        back.add(pal.tint(i, 0.06), rect(x - 3.5, y - 3.5, 7, 7, [k === 0 ? 0 : 3.5, k === 1 ? 0 : 3.5, 3.5, k === 2 ? 0 : 3.5]));
        top.hole(pal.dark(i), circle(x, y, 3.5) + circle(x, y, 2.5));
        back.add(pal.light, circle(x, y, 2.5));
        const half = (c, side) => { const [ax, ay] = s.turnTo(-1.5, 0), P = v => Math.round(v * U); top.add(c, `M${P(x + ax)} ${P(y + ay)}A150 150 0 0 ${side} ${P(x - ax)} ${P(y - ay)}z`); };
        half(pal.dark(i + 1), 1); half(pal.dark(i + 2), 0);
      });
      for (const [ax, ay] of s.aligns) {
        back.add(pal.tint(s.hue(ax, ay, 1), 0.06), rect(ax - 2, ay - 2, 5, 5, [2.5, 0, 2.5, 0]));
        top.hole(pal.dark(s.hue(ax, ay, 0)), circle(ax + 0.5, ay + 0.5, 2.5) + circle(ax + 0.5, ay + 0.5, 1.5));
        back.add(pal.light, circle(ax + 0.5, ay + 0.5, 1.5));
        top.add(pal.dark(s.hue(ax, ay, 1)), circle(ax + 0.5, ay + 0.5, 0.6));
      }
      return { body: back + top };
    },
  },

  // ── 彩針糖：甜甜圈上的糖條 ──────────────────────────────────
  {
    id: 'sprinkle', name: '彩針糖', palette: 'cocoa', frame: 'square', min: 3,
    plan: s => scatter(s, [block(1, 3), block(3, 1), block(1, 2), block(2, 1)], { halo: true, tries: 1200 }),
    draw(s) {
      const { pal, t } = s, r = lerp(0.4, 0.29, t), body = new Layer(), shine = new Layer();
      const hi = lerp(0.24, 0.3, t);
      for (const b of pack(s, 1, [[1, 3], [3, 1], [1, 2], [2, 1]])) {
        const c = s.hue(b.x, b.y, Math.floor(s.rnd(b.x, b.y, 71) * pal.count)), tilt = [6.2, 0.66, 0.34][Math.max(b.w, b.h) - 1] * lerp(0.75, 1, t), a = (s.rnd(b.x, b.y, 72) - 0.5) * tilt + (b.h > 1 ? TAU / 4 : 0);
        const l = (Math.max(b.w, b.h) - 1) / 2 + (b.w * b.h > 1 ? 0.06 : 0), ux = Math.cos(a), uy = Math.sin(a), x = b.cx, y = b.cy;
        if (b.w * b.h === 1) {
          const k = s.rnd(b.x, b.y, 73);
          body.add(pal.dark(c), k < 0.4 ? circle(x, y, r + 0.05) : k < 0.7 ? polar(x, y, q => 0.38 + 0.1 * Math.cos(5 * q), 30, k * 40) : capsule(x - ux * 0.16, y - uy * 0.16, x + ux * 0.16, y + uy * 0.16, r));
          if (k < 0.4) shine.add(pal.shade(c, hi), circle(x - 0.13, y - 0.14, 0.085));
          continue;
        }
        body.add(pal.dark(c), capsule(x - ux * l, y - uy * l, x + ux * l, y + uy * l, r));
        const ox = uy * r * 0.48, oy = -ux * r * 0.48;
        shine.add(pal.shade(c, hi), capsule(x - ux * (l - 0.05) + ox, y - uy * (l - 0.05) + oy, x + ux * (l - 0.35) + ox, y + uy * (l - 0.35) + oy, 0.055));
      }
      s.eyes.forEach(([x, y], e) => {
        const i = s.hue(x, y, e);
        body.hole(pal.dark(i), circle(x, y, 3.5) + circle(x, y, 2.5));
        for (let k = 0; k < 12; k++) {
          const a = (k + s.rnd(e, k, 74) * 0.5) / 12 * TAU, b = a + 1 + s.rnd(e, k, 75), X = x + Math.cos(a) * 3, Y = y + Math.sin(a) * 3;
          shine.add(pal.shade(i + 1 + k, hi), capsule(X - Math.cos(b) * 0.14, Y - Math.sin(b) * 0.14, X + Math.cos(b) * 0.14, Y + Math.sin(b) * 0.14, 0.08));
        }
        body.add(pal.dark(i + 1), circle(x, y, 1.5));
        shine.add(pal.shade(i + 1, hi), capsule(x - 0.95, y - 0.35, x - 0.4, y - 0.92, 0.12));
      });
      for (const [ax, ay] of s.aligns) {
        body.hole(pal.dark(s.hue(ax, ay, 1)), circle(ax + 0.5, ay + 0.5, 2.5) + circle(ax + 0.5, ay + 0.5, 1.5));
        body.add(pal.dark(s.hue(ax, ay, 0)), circle(ax + 0.5, ay + 0.5, 0.62));
      }
      return { body: body + shine };
    },
  },

  // ── 珊瑚：深色格子連成會分岔的管子 ──────────────────────────
  {
    id: 'coral', name: '珊瑚', palette: 'wine', frame: 'square', min: 5, ecl: 'M', thin: 0.17,
    draw(s) {
      const { pal, t } = s, w = lerp(0.66, 0.46, t), tube = new Layer(), solid = new Layer();
      for (const g of groups(s)) {
        const own = new Set(g.map(c => c.join())), [kx, ky] = g.reduce((a, b) => (s.rnd(b[0], b[1], 3) > s.rnd(a[0], a[1], 3) ? b : a));
        const c = s.hue(kx, ky, Math.floor(s.rnd(kx, ky, 5) * pal.count)), seen = new Set([[kx, ky].join()]);
        // 隨機深度優先：走到底才分岔，長出來就像珊瑚
        const runs = [], walk = (x, y, run) => {
          const go = [[1, 0], [-1, 0], [0, 1], [0, -1]].sort((a, b) => s.rnd(x + a[0], y + a[1], 81) - s.rnd(x + b[0], y + b[1], 81));
          let first = true;
          for (const [dx, dy] of go) {
            const k = [x + dx, y + dy].join();
            if (!own.has(k) || seen.has(k)) continue;
            seen.add(k);
            if (first) { run.push([x + dx + 0.5, y + dy + 0.5]); first = false; walk(x + dx, y + dy, run); }
            else { const next = [[x + 0.5, y + 0.5], [x + dx + 0.5, y + dy + 0.5]]; runs.push(next); walk(x + dx, y + dy, next); }
          }
        };
        const main = [[kx + 0.5, ky + 0.5]];
        runs.push(main);
        walk(kx, ky, main);
        for (const p of runs) {
          if (p.length === 1) { solid.add(pal.dark(c), circle(p[0][0], p[0][1], w * 0.62)); continue; }
          tube.stroke(pal.dark(c), w, bend(p, lerp(0.4, 0.24, t)));
        }
      }
      s.eyes.forEach(([x, y], e) => {
        const i = s.hue(x, y, e);
        solid.hole(pal.dark(i), squircle(x, y, 3.5, 3.6) + squircle(x, y, 2.5, 3.6));
        solid.add(pal.dark(i + 1), squircle(x, y, 1.5, 3.6));
      });
      for (const [ax, ay] of s.aligns) {
        solid.hole(pal.dark(s.hue(ax, ay, 2)), squircle(ax + 0.5, ay + 0.5, 2.45, 4) + squircle(ax + 0.5, ay + 0.5, 1.5, 3.4));
        solid.add(pal.dark(s.hue(ax, ay, 0)), circle(ax + 0.5, ay + 0.5, 0.6));
      }
      return { body: tube + solid };
    },
  },

  // ── 十字繡：深色格粗線、淺色格淡線，整塊布都繡滿 ─────────────
  {
    id: 'stitch', name: '十字繡', palette: 'navy', frame: 'diamond', min: 5, thin: 0.11,
    plan: s => scatter(s, [[[1, 0], [0, 1], [1, 1], [2, 1], [1, 2]], block(2, 2), [[0, 0], [1, 1], [2, 2]]], { halo: false, mix: 0.35 }),
    draw(s) {
      const { pal, t, n } = s, a = new Layer(), b = new Layer(), pale = new Layer(), w = lerp(0.36, 0.3, t), e = 0.27;
      const x1 = (x, y, L, c, W) => L.stroke(c, W, line([[x - e, y - e], [x + e, y + e]])), x2 = (x, y, L, c, W) => L.stroke(c, W, line([[x + e, y - e], [x - e, y + e]]));
      for (let y = -s.pad; y < n + s.pad; y++) for (let x = -s.pad; x < n + s.pad; x++) {
        if (!s.has(x, y) || s.bare(x, y)) continue;
        const cx = x + 0.5, cy = y + 0.5, eye = s.eyes.findIndex(([ex, ey]) => Math.abs(cx - ex) < 3.6 && Math.abs(cy - ey) < 3.6);
        if (s.dark(x, y)) {
          const c = s.hue(x, y, 0);
          if (eye >= 0 || s.kind(x, y) === KIND.ALIGN) pale.add(pal.shade(c, 0.1), rect(x - 0.01, y - 0.01, 1.02, 1.02));
          else pale.add(pal.shade(c, 0.12), rect(x + 0.2, y + 0.2, 0.6, 0.6, 0.2));
          x1(cx, cy, a, pal.shade(c, -0.05), w); x2(cx, cy, b, pal.shade(c, 0.03), w);
        } else { const c = s.hue(x, y, 0); x1(cx, cy, pale, pal.tint(c, 0.05), 0.17); x2(cx, cy, pale, pal.tint(c, 0.035), 0.17); }
      }
      return { body: pale + a + b };
    },
  },

  // ── 寶石：每格切四個面，大塊的切成八角大顆 ─────────────────
  {
    id: 'gem', name: '寶石', palette: 'grape', frame: 'square', min: 4,
    plan: s => scatter(s, [block(2, 2), block(2, 2), block(3, 3)], { mix: 0.25, tries: 900 }),
    draw(s) {
      const { pal, t } = s, L = new Layer(), g = lerp(0.03, 0.08, t);
      // 光從螢幕左上來：面朝哪邊就決定深淺
      const [lx, ly] = s.turnTo(-0.55, -0.83), lit = (nx, ny) => (nx * lx + ny * ly) * 0.1;
      const facet = (x, y, ro, ri, cutO, cutI, c) => {
        const ringOf = (r, cut) => [[-cut, -r], [cut, -r], [r, -cut], [r, cut], [cut, r], [-cut, r], [-r, cut], [-r, -cut]];
        const O = ringOf(ro, cutO), I = ringOf(ri, cutI);
        for (let i = 0; i < 8; i++) {
          const j = (i + 1) % 8, mx = (O[i][0] + O[j][0]) / 2, my = (O[i][1] + O[j][1]) / 2, l = Math.hypot(mx, my) || 1;
          L.add(pal.shade(c, lit(mx / l, my / l)), poly([O[i], O[j], I[j], I[i]].map(([a, b]) => [x + a, y + b])));
        }
        return I.map(([a, b]) => [x + a, y + b]);
      };
      const gem = (x, y, z, c) => {
        const r = z / 2 - g;
        if (z < 1.6) {
          const q = [[-r, -r], [r, -r], [r, r], [-r, r]];
          q.forEach((p, i) => { const e = q[(i + 1) % 4], nx = (p[0] + e[0]) / 2 / r, ny = (p[1] + e[1]) / 2 / r; L.add(pal.shade(c, lit(nx, ny)), poly([[x + p[0], y + p[1]], [x + e[0], y + e[1]], [x, y]])); });
          return;
        }
        facet(x, y, r, r * 0.74, r * 0.55, r * 0.42, c);
        const top = facet(x, y, r * 0.74, r * 0.46, r * 0.42, r * 0.24, c);
        L.add(pal.shade(c, 0.055), poly(top));
      };
      const hue = (x, y) => s.hue(x, y, 0);
      each(s, 0, (x, y, i, j) => { if (s.rnd(i, j, 92) < 0.3) L.add(pal.tint(s.hue(i, j, i + j), 0.05), poly([[x, y - 0.2], [x + 0.2, y], [x, y + 0.2], [x - 0.2, y]])); });
      for (const b of pack(s, 1, [[3, 3], [2, 2]])) gem(b.cx, b.cy, b.w, hue(b.cx, b.cy));
      s.eyes.forEach(([x, y]) => {
        const c = hue(x, y);
        facet(x, y, 3.5, 3.0, 2.2, 1.9, c); facet(x, y, 3.0, 2.5, 1.9, 1.55, c);
        gem(x, y, 3.1, c + 1);
      });
      for (const [ax, ay] of s.aligns) { const c = hue(ax, ay); facet(ax + 0.5, ay + 0.5, 2.48, 1.5, 1.5, 0.95, c); gem(ax + 0.5, ay + 0.5, 1.15, c + 1); }
      return { body: String(L) };
    },
  },

  // ── 彩繪玻璃：整面都是顏色，沒有「底」。深玻璃、淺玻璃各讀各的 ──
  {
    id: 'glass', name: '彩繪玻璃', palette: 'cobalt', frame: 'square', min: 4, full: true,
    plan: s => scatter(s, [block(2, 2), block(2, 2), block(1, 2), block(2, 1)], { halo: false, mix: 0.45, tries: 900 }),
    draw(s) {
      const { pal, t, n } = s, L = new Layer(), lead = lerp(0.075, 0.05, t), wob = lerp(0.2, 0.34, t);
      const out = (x, y) => !s.has(x, y);
      // 每格一片玻璃，種子點隨機偏一點，再用中垂線切出不規則多邊形
      const seed = (x, y) => [x + 0.5 + (s.rnd(x, y, 111) - 0.5) * wob * 2, y + 0.5 + (s.rnd(x, y, 112) - 0.5) * wob * 2];
      const cut = (pts, [ax, ay], [bx, by], gap) => {
        const nx = bx - ax, ny = by - ay, l = Math.hypot(nx, ny), d = (nx * (ax + bx) + ny * (ay + by)) / 2 - gap * l, r = [];
        pts.forEach((p, i) => {
          const q = pts[(i + 1) % pts.length], u = nx * p[0] + ny * p[1] - d, v = nx * q[0] + ny * q[1] - d;
          if (u <= 0) r.push(p);
          if (u * v < 0) r.push([p[0] + (q[0] - p[0]) * u / (u - v), p[1] + (q[1] - p[1]) * u / (u - v)]);
        });
        return r;
      };
      for (let y = -s.pad; y < n + s.pad; y++) for (let x = -s.pad; x < n + s.pad; x++) {
        if (out(x, y) || s.special(x, y)) continue;
        const me = seed(x, y), v = s.dark(x, y);
        let pts = [[x - 0.6, y - 0.6], [x + 1.6, y - 0.6], [x + 1.6, y + 1.6], [x - 0.6, y + 1.6]];
        for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) {
          if (!i && !j) continue;
          const X = x + i, Y = y + j;
          if (out(X, Y) || s.special(X, Y)) continue;
          pts = cut(pts, me, seed(X, Y), lead / 2);
        }
        // 靠邊、靠近眼睛的地方照格線切齊
        const lim = (X, Y) => out(X, Y) || s.special(X, Y);
        const clip = (axis, at, keepLess) => { const o = []; pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length], u = (p[axis] - at) * (keepLess ? 1 : -1), w = (q[axis] - at) * (keepLess ? 1 : -1); if (u <= 0) o.push(p); if (u * w < 0) { const k = u / (u - w); o.push([p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k]); } }); pts = o; };
        if (lim(x + 1, y)) clip(0, x + 1 - lead / 2, true);
        if (lim(x - 1, y)) clip(0, x + lead / 2, false);
        if (lim(x, y + 1)) clip(1, y + 1 - lead / 2, true);
        if (lim(x, y - 1)) clip(1, y + lead / 2, false);
        if (pts.length < 3) continue;
        const r = s.rnd(x, y, 113), k = s.rnd(x, y, 114);
        const z = s.hue(x, y, 0);
        L.add(v ? pal.shade(z, (k - 0.5) * 0.13) : r < 0.16 ? pal.tint(s.hue(x, y, 0), 0.05) : pal.wash(z, 0.02 + k * 0.1), poly(pts));
      }
      // 三顆眼睛是玫瑰花窗
      const pane = (x, y, r1, r2, a, b) => { const p = [], q = [], m = Math.max(2, Math.ceil((b - a) * 6)); for (let i = 0; i <= m; i++) { const u = a + (b - a) * i / m; p.push([x + Math.cos(u) * r2, y + Math.sin(u) * r2]); q.unshift([x + Math.cos(u) * r1, y + Math.sin(u) * r1]); } return poly([...p, ...q]); };
      const rose = (x, y, rings) => rings.forEach(([r1, r2, count, v, off]) => {
        for (let i = 0; i < count; i++) {
          const g = lead / 2 / ((r1 + r2) / 2 || 1), a = (i + off) / count * TAU + g, b = (i + 1 + off) / count * TAU - g;
          const px = x + Math.cos((a + b) / 2) * r2 * 0.9, py = y + Math.sin((a + b) / 2) * r2 * 0.9;
          L.add(v ? pal.shade(s.hue(px, py, i + Math.round(x)), [0.03, -0.04][i % 2]) : pal.tint(s.hue(px, py, i), 0.04 + (i % 2) * 0.05), pane(x, y, r1 + lead / 2, r2 - lead / 2, a, b));
        }
      });
      const bed = new Layer(), ringBed = (x, y, o, i) => bed.hole(pal.shade(s.hue(x, y, 0), -0.08), circle(x, y, o) + circle(x, y, i));
      s.eyes.forEach(([x, y]) => {
        [[-1, -1], [1, -1], [1, 1], [-1, 1]].forEach(([a, b], i) => L.add(pal.wash(s.hue(x + a * 3.2, y + b * 3.2, i + 1), 0.1), poly([[x + a * 3.47, y + b * 3.47], [x + a * 3.47, y + b * 1.35], [x + a * 3.05, y + b * 2.0], [x + a * 2.56, y + b * 2.56], [x + a * 2.0, y + b * 3.05], [x + a * 1.35, y + b * 3.47]])));
        ringBed(x, y, 3.5, 2.5);
        bed.add(pal.shade(s.hue(x, y, 0), -0.08), circle(x, y, 1.5));
        rose(x, y, [[2.5, 3.5, 16, 1, 0], [1.5, 2.5, 12, 0, 0.5], [0.62, 1.5, 8, 1, 0]]);
        L.add(pal.shade(s.hue(x, y, 2), 0.05), circle(x, y, 0.58));
      });
      for (const [ax, ay] of s.aligns) { ringBed(ax + 0.5, ay + 0.5, 2.5, 1.5); rose(ax + 0.5, ay + 0.5, [[1.5, 2.5, 12, 1, 0], [0.58, 1.5, 8, 0, 0.5]]); L.add(pal.shade(s.hue(ax, ay, 0), 0), circle(ax + 0.5, ay + 0.5, 0.56)); }
      return { defs: `<clipPath id="edge"><path d="${s.outline()}"/></clipPath>`, body: `<g clip-path="url(#edge)">${bed}${L}</g>` };
    },
  },

  // ── 流體：全部融成一灘，漸層流過去 ─────────────────────────
  {
    id: 'liquid', name: '流體', palette: 'rose', frame: 'square', min: 5,
    plan: s => currents(s, 4.6),
    draw(s) {
      const { pal, t } = s, at = field(s, lerp(0.36, 0.64, t));
      if (s.photo) return { defs: `<clipPath id="pool"><path clip-rule="evenodd" d="${at(0.47, 0.3)}"/></clipPath>`, body: `<g clip-path="url(#pool)">${s.picture('deep')}</g>` };
      return { defs: sweep(s, 'flow', pal.sweep, 0.7, 1), body: `<path fill="url(#flow)" fill-rule="evenodd" d="${at(0.47, 0.3)}"/>` };
    },
  },

  // ── 微塵：把點縮到最小，靠留白撐場 ─────────────────────────
  {
    id: 'dust', name: '微塵', palette: 'ink', frame: 'square', min: 4, ecl: 'M',
    draw(s) {
      const { pal, t, n } = s, L = new Layer(), small = lerp(0.34, 0.2, t), ring = lerp(0.85, 0.5, t);
      each(s, 1, (x, y, i, j) => {
        const d = Math.hypot(x - n / 2, y - n / 2) / (n * 0.7);
        L.add(pal.dark(s.hue(i, j, Math.floor(s.rnd(i, j, 11) * pal.count))), circle(x, y, lerp(small * 1.25, small, clamp(d))));
      });
      s.eyes.forEach(([x, y]) => { L.hole(pal.dark(s.hue(x, y, 0)), circle(x, y, 3 + ring / 2) + circle(x, y, 3 - ring / 2)); L.add(pal.dark(s.hue(x, y, 1)), circle(x, y, lerp(1.45, 1.2, t))); });
      for (const [ax, ay] of s.aligns) { L.hole(pal.dark(s.hue(ax, ay, 0)), circle(ax + 0.5, ay + 0.5, 2 + ring / 2) + circle(ax + 0.5, ay + 0.5, 2 - ring / 2)); L.add(pal.dark(s.hue(ax, ay, 1)), circle(ax + 0.5, ay + 0.5, 0.52)); }
      return { body: String(L) };
    },
  },
];

// 折線轉彎處改成圓弧（弧線離格子中心最多 0.12 格，掃描點還在管子裡）
function bend(p, r = 0.42) {
  const R = v => Math.round(v * U);
  let d = `M${R(p[0][0])} ${R(p[0][1])}`;
  for (let i = 1; i < p.length - 1; i++) {
    const [ax, ay] = p[i - 1], [x, y] = p[i], [bx, by] = p[i + 1];
    if ((ax === x && x === bx) || (ay === y && y === by)) continue;
    d += `L${R(x + (ax - x) * r)} ${R(y + (ay - y) * r)}Q${R(x)} ${R(y)} ${R(x + (bx - x) * r)} ${R(y + (by - y) * r)}`;
  }
  const e = p[p.length - 1];
  return d + `L${R(e[0])} ${R(e[1])}`;
}

// ── 照片：整張照片就是 QR，只在明暗不對的地方補一顆小點 ──────────
// 不放在造型牆裡，使用者選「融進去」時才會出現
export const PHOTO = {
  id: 'photo', name: '照片', palette: 'ink', frame: 'square', min: 6, photo: true,
  draw(s) {
    const { t, grid, aligns } = s, dots = new Layer(), rings = new Layer();
    const film = { low: lerp(0.36, 0.26, t), high: lerp(0.74, 0.84, t), detail: lerp(0.55, 0.95, t), rich: 1.12 };
    const r = lerp(0.43, 0.27, t), gap = lerp(0.4, 0.25, t);
    const ink = (q, y) => toHex(relight(q.rgb, clamp(y, 0.04, 0.975), 1.15));
    each(s, 0, (x, y, i, j) => dot(x, y, i, j, 0));
    each(s, 1, (x, y, i, j) => dot(x, y, i, j, 1));
    function dot(x, y, i, j, v) {
      if (!s.inQR(i, j) || s.kind(i, j) === KIND.GAP) return;
      const q = grid.at(i, j), mid = lerp(film.low, film.high, q.around), now = mid + (q.y - q.around) * film.detail, lack = v ? now - (mid - gap * 0.62) : mid + gap * 0.62 - now;
      if (lack <= 0) return;                                 // 照片這裡本來就夠深／夠淺，不用補
      dots.add(ink(q, v ? mid - gap : mid + gap), circle(x, y, r * lerp(0.72, 1, clamp(lack / gap))));
    }
    const bands = [], eye = (x, y, sizes) => {
      const q = grid.at(Math.floor(x), Math.floor(y)), deep = ink(q, lerp(0.14, 0.27, t)), pale = ink(q, lerp(0.965, 0.93, t));
      rings.add(pale, circle(x, y, sizes[0]));
      sizes.slice(1).forEach((z, k) => bands.push([k % 2 ? pale : deep, circle(x, y, z)]));
    };
    s.eyes.forEach(([x, y]) => eye(x, y, [lerp(4.4, 4.05, t), 3.5, 2.5, 1.5]));
    for (const [x, y] of aligns) eye(x + 0.5, y + 0.5, [lerp(3, 2.8, t), 2.5, 1.5, 0.6]);
    const solid = bands.map(([c, d]) => `<path fill="${c}" d="${d}"/>`).join('');
    const clip = s.frame === 'square' ? '' : `<clipPath id="shape"><path transform="{place}" d="${s.outline()}"/></clipPath>`;
    return { defs: clip, under: `<g${clip ? ' clip-path="url(#shape)"' : ''}>${s.picture(film, true)}</g>`, body: dots + rings + solid };
  },
};

export const styleOf = id => (id === 'photo' ? PHOTO : STYLES.find(s => s.id === id) || STYLES[0]);
