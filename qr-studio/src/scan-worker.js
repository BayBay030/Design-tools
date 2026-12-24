// ─────────────────────────────────────────────────────────────
// 考官：把成品變成「手機鏡頭真的會看到的畫面」，再交給兩個獨立的掃描程式讀
//   ZXing  很多掃碼 App 用的同一套引擎
//   jsQR   比較老、比較挑剔，當嚴格的那一位
// 全部在背景執行，不連網路。
// ─────────────────────────────────────────────────────────────
import '../vendor/jsQR.js';
import { prepareZXingModule, readBarcodes } from '../vendor/zxing-reader.js';
import wasmUrl from '../vendor/zxing_reader.wasm?url';

const jsQR = self.jsQR.default || self.jsQR;
const ready = prepareZXingModule({ overrides: { locateFile: () => wasmUrl }, fireImmediately: true });

// 每一種拍攝狀況。ppm = 一格在鏡頭裡佔幾個像素，越小代表站得越遠
export const SCENES = [
  { id: 'near', name: '正面', ppm: 8, soft: 0.5 },
  { id: 'far', name: '拿遠', ppm: 3.6, soft: 0.5 },
  { id: 'tiny', name: '更遠', ppm: 2.6, soft: 0.45 },
  { id: 'blur', name: '沒對焦', ppm: 7, soft: 2.4 },
  { id: 'shake', name: '手抖', ppm: 7, soft: 0.6, shake: 6.5 },
  { id: 'tilt', name: '斜著掃', ppm: 6.5, soft: 0.6, yaw: 0.62, pitch: 0.3, roll: 0.24 },
  { id: 'dim', name: '很暗', ppm: 6, soft: 0.8, gain: 0.34, base: 0.06, noise: 0.017 },
  { id: 'glare', name: '反光', ppm: 7, soft: 0.6, glare: 0.75, shade: 0.45 },
];

// 固定亂數：同一張圖每次考的題目都一樣
const noiseTable = new Float32Array(8192);
{ let a = 12345; const u = () => ((a = Math.imul(a, 1664525) + 1013904223 | 0) >>> 0) / 4294967296; for (let i = 0; i < 8192; i++) noiseTable[i] = Math.sqrt(-2 * Math.log(u() + 1e-9)) * Math.cos(6.2831853 * u()); }

function gauss(src, w, h, sigma) {
  if (sigma < 0.2) return src;
  const r = Math.ceil(sigma * 2.6), k = [];
  let sum = 0;
  for (let i = -r; i <= r; i++) { const v = Math.exp(-(i * i) / (2 * sigma * sigma)); k.push(v); sum += v; }
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (let i = -r; i <= r; i++) s += src[y * w + Math.min(w - 1, Math.max(0, x + i))] * k[i + r]; tmp[y * w + x] = s / sum; }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0; for (let i = -r; i <= r; i++) s += tmp[Math.min(h - 1, Math.max(0, y + i)) * w + x] * k[i + r]; out[y * w + x] = s / sum; }
  return out;
}

// gray：成品的明暗（0~1），W 像素見方，一格 = unit 像素
function shoot(gray, W, unit, sc) {
  const code = W / unit * sc.ppm, tilted = sc.yaw || sc.pitch || sc.roll;
  const S = Math.round(code * (tilted ? 1.22 : 1.1)), c = S / 2, k = unit / sc.ppm;
  let out = new Float32Array(S * S);
  const [cy, sy, cp, sp, cr, sr] = [Math.cos(sc.yaw || 0), Math.sin(sc.yaw || 0), Math.cos(sc.pitch || 0), Math.sin(sc.pitch || 0), Math.cos(sc.roll || 0), Math.sin(sc.roll || 0)];
  // 平面上的 (u,v) 轉到 3D 再投影；這裡直接解反函數
  const m = [cy * cr + sy * sp * sr, -cy * sr + sy * sp * cr, cp * sr, cp * cr, -sy * cr + cy * sp * sr, sy * sr + cy * sp * cr];
  const dist = code * 1.9, step = Math.max(1, Math.min(4, Math.round(k))), inv = 1 / (step * step);
  const desk = 0.62;
  const at = (x, y) => {
    if (x < 0 || y < 0 || x >= W - 1 || y >= W - 1) return desk;
    const i = x | 0, j = y | 0, fx = x - i, fy = y - j, o = j * W + i;
    return (gray[o] * (1 - fx) + gray[o + 1] * fx) * (1 - fy) + (gray[o + W] * (1 - fx) + gray[o + W + 1] * fx) * fy;
  };
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    let s = 0;
    for (let j = 0; j < step; j++) for (let i = 0; i < step; i++) {
      const px = x + (i + 0.5) / step - c, py = y + (j + 0.5) / step - c;
      let u = px, v = py;
      if (tilted) {
        const a = m[0] - px * m[4] / dist, b = m[1] - px * m[5] / dist, d = m[2] - py * m[4] / dist, e = m[3] - py * m[5] / dist, det = a * e - b * d;
        u = (px * e - b * py) / det; v = (a * py - d * px) / det;
      }
      s += at(u * k + W / 2, v * k + W / 2);
    }
    out[y * S + x] = s * inv;
  }
  if (sc.shake) {
    const L = sc.shake, t = new Float32Array(S * S);
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
      let s = 0, n = 0;
      for (let d = -L / 2; d <= L / 2; d++) { const X = Math.round(x + d * 0.94), Y = Math.round(y + d * 0.34); if (X >= 0 && Y >= 0 && X < S && Y < S) { s += out[Y * S + X]; n++; } }
      t[y * S + x] = s / n;
    }
    out = t;
  }
  out = gauss(out, S, S, sc.soft);
  const gain = sc.gain ?? 1, base = sc.base ?? 0, nz = sc.noise ?? 0.008, data = new Uint8ClampedArray(S * S * 4);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    let v = out[y * S + x];
    if (sc.shade) v *= 1 - sc.shade * (x + y) / (2 * S);
    if (sc.glare) { const d = Math.hypot(x - S * 0.66, y - S * 0.6) / (S * 0.2); v += sc.glare * Math.exp(-d * d) * (1 - v); }
    v = v * gain + base + noiseTable[(x * 131 + y * 7919 + ((x * y) >> 3)) & 8191] * nz;
    const o = (y * S + x) * 4;
    data[o] = data[o + 1] = data[o + 2] = v * 255; data[o + 3] = 255;
  }
  return { data, width: S, height: S, colorSpace: 'srgb' };
}

const zxing = async (img, text) => {
  const r = await readBarcodes(img, { formats: ['QRCode'], tryHarder: true, tryRotate: true, tryInvert: false, tryDownscale: true, maxNumberOfSymbols: 1 });
  return r[0]?.text === text;
};
const strict = (img, text) => { try { return jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' })?.data === text; } catch { return false; } };

self.onmessage = async ({ data: m }) => {
  await ready;
  const { id, text, width: W, unit, rgba, thumbs, scenes, plain } = m;
  try {
    const px = new Uint8ClampedArray(rgba);
    if (plain) {                                          // 存檔前驗成品：原圖直接讀
      const img = { data: px, width: W, height: m.height || W, colorSpace: 'srgb' };
      return self.postMessage({ id, ok: await zxing(img, text) || strict(img, text) });
    }
    const gray = new Float32Array(W * W);
    for (let i = 0, o = 0; i < gray.length; i++, o += 4) gray[i] = (px[o] * 0.299 + px[o + 1] * 0.587 + px[o + 2] * 0.114) / 255;
    const out = [], pass = [];
    for (const sc of SCENES) {
      if (scenes && !scenes.includes(sc.id)) continue;
      const img = shoot(gray, W, unit, sc);
      const r = { id: sc.id, name: sc.name, zxing: await zxing(img, text), strict: strict(img, text) };
      if (thumbs) { r.size = img.width; r.image = img.data.buffer; pass.push(img.data.buffer); }
      out.push(r);
    }
    self.postMessage({ id, results: out }, pass);
  } catch (e) { self.postMessage({ id, error: String(e?.stack || e) }); }
};
