// ─────────────────────────────────────────────────────────────
// 跟考官溝通：把 SVG 變成點陣圖 → 送進背景 → 拿成績單回來
// ─────────────────────────────────────────────────────────────
import { toSVG } from './compose.js';
import { U } from './draw.js';

let worker = null, serial = 0;
const waiting = new Map();
function boss() {
  if (!worker) {
    worker = new Worker(new URL('./scan-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => { const w = waiting.get(data.id); waiting.delete(data.id); if (w) data.error ? w.no(new Error(data.error)) : w.yes(data); };
    worker.onerror = e => { for (const w of waiting.values()) w.no(new Error(e.message || 'worker')); waiting.clear(); };
  }
  return worker;
}
const ask = (msg, pass) => new Promise((yes, no) => { const id = ++serial; waiting.set(id, { yes, no }); boss().postMessage({ ...msg, id }, pass); });

// SVG 字串 → 畫布
export async function paint(svg, size, back = null) {
  const img = new Image();
  img.decoding = 'async';
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  await img.decode();
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d', { willReadFrequently: true });
  if (back) { g.fillStyle = back; g.fillRect(0, 0, size, size); }
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, 0, 0, size, size);
  return c;
}

const UNIT = 8;                                            // 考試用的點陣圖：一格 8 像素
export async function examine(work, { thumbs = false, scenes = null } = {}) {
  const size = Math.round(work.view / U * UNIT);
  const c = await paint(toSVG(work, { size }), size, '#fff');
  const { data } = c.getContext('2d').getImageData(0, 0, size, size);
  const r = await ask({ text: work.qr.text, width: size, unit: size / (work.view / U), rgba: data.buffer, thumbs, scenes }, [data.buffer]);
  return grade(r.results);
}

// 直接讀一張現成的畫布（存檔前驗貨用），太大的先縮到 1000
export async function verify(canvas, text) {
  let c = canvas;
  if (c.width > 1000) {
    c = document.createElement('canvas');
    c.width = c.height = 1000;
    const g = c.getContext('2d');
    g.imageSmoothingQuality = 'high'; g.fillStyle = '#fff'; g.fillRect(0, 0, 1000, 1000); g.drawImage(canvas, 0, 0, 1000, 1000);
  }
  const { data } = c.getContext('2d').getImageData(0, 0, c.width, c.height);
  return (await ask({ text, width: c.width, height: c.height, rgba: data.buffer, plain: true }, [data.buffer])).ok;
}

// 成績單 → 等級。steady 穩、edge 極限（還讀得到，但挑環境）、fail 讀不到
export function grade(results) {
  const zx = results.filter(r => r.zxing).length, js = results.filter(r => r.strict).length, n = results.length;
  const near = results.find(r => r.id === 'near'), any = results.filter(r => r.zxing || r.strict).length;
  const level = near && !near.zxing && !near.strict ? 'fail' : any === n && js >= n - 3 ? 'steady' : any >= n - 2 ? 'edge' : 'fail';
  return { results, zx, js, any, total: n, level };
}
