// ─────────────────────────────────────────────────────────────
// 使用者放進來的圖：讀檔、去底、當 logo 的遮罩、當照片的取色
// 全部在瀏覽器裡處理，圖不會離開這台電腦
// ─────────────────────────────────────────────────────────────
import { clamp, lerp } from './draw.js';

const board = (w, h) => {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
  return [c, c.getContext('2d', { willReadFrequently: true })];
};

// 讀進來一律先轉成 data URL 再畫：直接用 blob 網址的話，雙擊開檔時畫布會被瀏覽器鎖住、存不出圖
export async function readPicture(file) {
  const url = await new Promise((yes, no) => { const r = new FileReader(); r.onload = () => yes(r.result); r.onerror = no; r.readAsDataURL(file); });
  const img = new Image();
  img.src = url;
  await img.decode();
  const w = img.naturalWidth || 1024, h = img.naturalHeight || 1024, k = Math.min(1, 1600 / Math.max(w, h)) * (file.type === 'image/svg+xml' ? Math.max(1, 1200 / Math.max(w, h)) : 1);
  const [canvas, g] = board(w * k, h * k);
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, canvas.width, canvas.height);
  const px = g.getImageData(0, 0, canvas.width, canvas.height);
  const cut = hasHoles(px) ? canvas : removeGround(px);
  return { name: file.name, full: canvas, cut: cut ? trim(cut) : null };
}

function hasHoles({ data }) {
  let n = 0;
  for (let i = 3; i < data.length; i += 4) if (data[i] < 200) n++;
  return n > data.length / 4 * 0.01;
}

// 底色是單一顏色（白底 logo 最常見）就從四周往內把底挖掉；不是單色底就不動
function removeGround({ data, width: w, height: h }) {
  const rim = [];
  for (let x = 0; x < w; x += 2) rim.push(x, (h - 1) * w + x);
  for (let y = 0; y < h; y += 2) rim.push(y * w, y * w + w - 1);
  const mid = [0, 1, 2].map(c => { const v = rim.map(i => data[i * 4 + c]).sort((a, b) => a - b); return v[v.length >> 1]; });
  const far = i => Math.hypot(data[i * 4] - mid[0], data[i * 4 + 1] - mid[1], data[i * 4 + 2] - mid[2]);
  if (rim.filter(i => far(i) < 26).length < rim.length * 0.9) return null;
  const out = new Uint8ClampedArray(data), seen = new Uint8Array(w * h), stack = rim.filter(i => far(i) < 40);
  for (const i of stack) seen[i] = 1;
  while (stack.length) {
    const i = stack.pop(), x = i % w, d = far(i);
    out[i * 4 + 3] = clamp((d - 18) / 40) * 255;
    if (d > 40) continue;
    for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < w * h && !seen[j] && far(j) < 58) { seen[j] = 1; stack.push(j); }
  }
  const [c, g] = board(w, h);
  g.putImageData(new ImageData(out, w, h), 0, 0);
  return c;
}

function trim(c) {
  const g = c.getContext('2d', { willReadFrequently: true }), { data } = g.getImageData(0, 0, c.width, c.height);
  let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
  for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) if (data[(y * c.width + x) * 4 + 3] > 20) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  if (x1 < 0) return null;
  const [o, q] = board(x1 - x0 + 1, y1 - y0 + 1);
  q.drawImage(c, -x0, -y0);
  return o;
}

// ── 當 logo ──────────────────────────────────────────────────
// 回傳一個「在版面上的 logo」：知道自己蓋到哪些格子、那些格子看起來是深還是淺
export function asLogo(pic, { size = 0.3, plate = false } = {}) {
  let art = plate || !pic.cut ? pic.full : pic.cut;
  if (art !== pic.cut) {                                    // 沒去底的圖：裁成圓角
    const [c, g] = board(art.width, art.height);
    g.beginPath(); g.roundRect(0, 0, c.width, c.height, Math.min(c.width, c.height) * 0.16); g.clip(); g.drawImage(art, 0, 0);
    art = c;
  }
  return placed(art, size, 0);
}

// lip：貼紙邊有多寬（佔 logo 短邊的比例，已經畫在圖裡）
function placed(art, size, lip) {
  const ratio = clamp(art.width / art.height, 0.28, 3.6), grids = new Map(), prints = new Map(), stickers = new Map();
  const logo = {
    ratio, picks: new Map(), edge: lip ? null : edgeLuma(art),
    // n：QR 一邊幾格；回傳 logo 的寬高（單位：格）。面積固定，不會因為長條形就特別大
    box: n => { const w = size * n * Math.sqrt(ratio), h = size * n / Math.sqrt(ratio), k = Math.min(1, n * 0.82 / Math.max(w, h)); return [w * k, h * k]; },
    prepare(n) {
      if (grids.has(n)) return grids.get(n);
      const [w, h] = this.box(n), K = 8, pad = 2, [c, g] = board((w + pad * 2) * K, (h + pad * 2) * K);
      g.imageSmoothingQuality = 'high';
      g.drawImage(art, pad * K, pad * K, w * K, h * K);
      const { data, width: W, height: H } = g.getImageData(0, 0, c.width, c.height);
      // 以 logo 中心為原點、單位是格，看一點附近：蓋到幾成？亮度多少？
      const look = (x, y, r) => {
        const cx = (x + w / 2 + pad) * K, cy = (y + h / 2 + pad) * K;
        let a = 0, l = 0, m = 0;
        for (let j = -r; j <= r; j++) for (let i = -r; i <= r; i++) {
          if (i * i + j * j > r * r) continue;
          const X = Math.round(cx + i), Y = Math.round(cy + j);
          m++;
          if (X < 0 || Y < 0 || X >= W || Y >= H) continue;
          const o = (Y * W + X) * 4, k = data[o + 3] / 255;
          a += k; l += k * (data[o] * 0.299 + data[o + 1] * 0.587 + data[o + 2] * 0.114) / 255;
        }
        return { cover: a / m, luma: a ? l / a : 1 };
      };
      grids.set(n, { w, h, look: (x, y) => look(x, y, 2), near: (x, y) => look(x, y, 7).cover > 0.02 });
      return grids.get(n);
    },
    href(px) {
      if (!prints.has(px)) {
        const k = Math.min(1, px / Math.max(art.width, art.height)), [c, g] = board(art.width * k, art.height * k);
        g.imageSmoothingQuality = 'high';
        g.drawImage(art, 0, 0, c.width, c.height);
        prints.set(px, c.toDataURL('image/png'));
      }
      return prints.get(px);
    },
    // 加一圈貼紙邊：把輪廓往外擴，墊在底下
    sticker(color) {
      if (!stickers.has(color)) {
        if (stickers.size > 30) stickers.clear();
        const k = Math.min(1, 700 / Math.max(art.width, art.height)), w = art.width * k, h = art.height * k, r = Math.min(Math.min(w, h) * 0.12, Math.sqrt(w * h) * 0.09);
        const [c, g] = board(w + r * 2, h + r * 2);
        g.imageSmoothingQuality = 'high';
        for (let i = 0; i < 40; i++) g.drawImage(art, r + Math.cos(i / 40 * 6.2832) * r, r + Math.sin(i / 40 * 6.2832) * r, w, h);
        g.globalCompositeOperation = 'source-in';
        g.fillStyle = color; g.fillRect(0, 0, c.width, c.height);
        g.globalCompositeOperation = 'source-over';
        g.drawImage(art, r, r, w, h);
        stickers.set(color, placed(c, size * Math.sqrt(c.width * c.height / (w * h)), 1));
      }
      return stickers.get(color);
    },
  };
  return logo;
}

// logo 邊緣一圈的平均亮度：跟底色太像就要加貼紙邊
function edgeLuma(art) {
  const [c, g] = board(96, 96);
  g.drawImage(art, 2, 2, 92, 92);
  const { data } = g.getImageData(0, 0, c.width, c.height), a = (x, y) => (x < 0 || y < 0 || x > 95 || y > 95 ? 0 : data[(y * 96 + x) * 4 + 3]);
  let l = 0, n = 0;
  for (let y = 0; y < 96; y++) for (let x = 0; x < 96; x++) {
    if (a(x, y) < 200 || Math.min(a(x - 3, y), a(x + 3, y), a(x, y - 3), a(x, y + 3)) > 60) continue;
    const o = (y * 96 + x) * 4;
    l += (data[o] * 0.299 + data[o + 1] * 0.587 + data[o + 2] * 0.114) / 255; n++;
  }
  return n ? l / n : 0.5;
}

// ── 當照片 ───────────────────────────────────────────────────
// 把一個顏色調到指定的明暗：變亮就摻白、變暗就等比壓低，色相不會跑掉
export function relight([r, g, b], want, rich = 1) {
  let l = r * 0.299 + g * 0.587 + b * 0.114;
  if (rich !== 1) { r = clamp(l + (r - l) * rich); g = clamp(l + (g - l) * rich); b = clamp(l + (b - l) * rich); l = r * 0.299 + g * 0.587 + b * 0.114; }
  if (want > l) { const k = (want - l) / (1 - l || 1); return [r + (1 - r) * k, g + (1 - g) * k, b + (1 - b) * k]; }
  const k = want / (l || 1);
  return [r * k, g * k, b * k];
}

// crop：使用者拖出來的取景（x、y 是 0~1 的位置，zoom 是放大倍率）
export function asPhoto(pic, crop = { x: 0.5, y: 0.5, zoom: 1 }) {
  const src = pic.full, side = Math.min(src.width, src.height) / crop.zoom;
  const x0 = (src.width - side) * crop.x, y0 = (src.height - side) * crop.y, memo = new Map();
  const keep = (key, make) => { if (!memo.has(key)) { if (memo.size > 60) memo.clear(); memo.set(key, make()); } return memo.get(key); };
  const pixels = px => keep(`px${px}`, () => {
    const [, g] = board(px, px);
    g.fillStyle = '#fff'; g.fillRect(0, 0, px, px);
    g.imageSmoothingQuality = 'high';
    g.drawImage(src, x0, y0, side, side, 0, 0, px, px);
    return g.getImageData(0, 0, px, px);
  });
  return {
    // 縮到「一格一色」，同時算出附近一大片的平均亮度
    grid: s => keep(`grid${s.n}|${s.frame}|${s.F.view.toFixed(2)}`, () => mosaic(pixels, s)),
    // 沖印：把照片的明暗壓進指定的範圍，回傳可以塞進 SVG 的圖
    print: (s, { low, high, detail, rich = 1 }, px) => keep(`print${s.n}|${s.frame}|${low.toFixed(3)}|${high.toFixed(3)}|${detail.toFixed(3)}|${px}`, () => develop(pixels, s, { low, high, detail, rich }, px)),
  };
}

function mosaic(pixels, s) {
  const K = 5, px = Math.round(s.F.view * K), { data } = pixels(px), cells = new Map(), key = (x, y) => (y + s.pad) * s.G + x + s.pad, all = [];
  const every = fn => { for (let y = -s.pad; y < s.n + s.pad; y++) for (let x = -s.pad; x < s.n + s.pad; x++) if (s.has(x, y)) fn(x, y); };
  every((x, y) => {
    const [u, v] = s.toView(x + 0.5, y + 0.5), t = [0, 0, 0];
    let m = 0;
    for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) {
      const X = Math.floor(u * K) + i, Y = Math.floor(v * K) + j;
      if (X < 0 || Y < 0 || X >= px || Y >= px) continue;
      const o = (Y * px + X) * 4;
      t[0] += data[o]; t[1] += data[o + 1]; t[2] += data[o + 2]; m++;
    }
    const rgb = t.map(q => q / (m || 1) / 255), luma = rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114;
    cells.set(key(x, y), { rgb, luma });
    all.push(luma);
  });
  // 自動拉開對比：灰灰的照片才有深淺可用
  all.sort((a, b) => a - b);
  const lo = all[Math.floor(all.length * 0.03)] ?? 0, hi = all[Math.floor(all.length * 0.97)] ?? 1, gain = 1 / Math.max(0.25, hi - lo);
  const level = l => clamp(lerp(l, (l - lo) * gain, 0.7));
  for (const q of cells.values()) q.y = level(q.luma);
  const R = 3;
  every((x, y) => {
    let sum = 0, w = 0;
    for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) {
      if (!s.has(x + i, y + j)) continue;
      const k = Math.exp(-(i * i + j * j) / 9);
      sum += cells.get(key(x + i, y + j)).y * k; w += k;
    }
    cells.get(key(x, y)).around = sum / w;
  });
  return { at: (x, y) => cells.get(key(x, y)), level };
}

// 每一塊地方都要同時容得下「更深的點」和「更淺的點」，所以大明大暗先壓回範圍內，細節另外疊回去
function develop(pixels, s, { low, high, detail, rich }, px) {
  const from = pixels(px).data, grid = s.grid, k = s.F.view / px, step = 8, W = Math.ceil(px / step) + 2, base = new Float32Array(W * W);
  let last = 0.5;
  for (let j = 0; j < W; j++) for (let i = 0; i < W; i++) {
    const [x, y] = s.fromView(i * step * k, j * step * k), q = grid.at(Math.min(s.n + s.pad - 1, Math.max(-s.pad, Math.floor(x))), Math.min(s.n + s.pad - 1, Math.max(-s.pad, Math.floor(y))));
    if (q) last = q.around;
    base[j * W + i] = last;
  }
  const [c, g] = board(px, px), im = g.createImageData(px, px), to = im.data;
  for (let y = 0; y < px; y++) {
    const j = (y / step) | 0, fy = y / step - j;
    for (let x = 0; x < px; x++) {
      const i = (x / step) | 0, fx = x / step - i, o = (y * px + x) * 4, a = j * W + i;
      const m = (base[a] * (1 - fx) + base[a + 1] * fx) * (1 - fy) + (base[a + W] * (1 - fx) + base[a + W + 1] * fx) * fy;
      // 跟 relight() 同一套算法，直接攤開寫（一張圖幾十萬個像素，少建陣列快很多）
      let r = from[o] / 255, gg = from[o + 1] / 255, b = from[o + 2] / 255, l = r * 0.299 + gg * 0.587 + b * 0.114;
      const want = clamp(low + (high - low) * m + (grid.level(l) - m) * detail, 0.01, 0.99);
      r = clamp(l + (r - l) * rich); gg = clamp(l + (gg - l) * rich); b = clamp(l + (b - l) * rich); l = r * 0.299 + gg * 0.587 + b * 0.114;
      if (want > l) { const q = (want - l) / (1 - l || 1); r += (1 - r) * q; gg += (1 - gg) * q; b += (1 - b) * q; } else { const q = want / (l || 1); r *= q; gg *= q; b *= q; }
      to[o] = r * 255; to[o + 1] = gg * 255; to[o + 2] = b * 255; to[o + 3] = 255;
    }
  }
  g.putImageData(im, 0, 0);
  return c.toDataURL('image/jpeg', px > 700 ? 0.92 : 0.86);
}
