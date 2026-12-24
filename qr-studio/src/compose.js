// ─────────────────────────────────────────────────────────────
// 組圖流程：外框 → 造型先許願（哪裡要大花、哪裡要留白）→ 編碼核心解方程式 → 畫成 SVG
// ─────────────────────────────────────────────────────────────
import { build, freedom, layout, sizeOf, KIND } from './qr.js';
import { relight } from './art.js';
import { rng, hash, lerp, clamp, tone, hexToLch, toHex, circle, rect, Layer, U } from './draw.js';

// ── 外框 ─────────────────────────────────────────────────────
// turn：整張轉幾度。菱形和愛心轉 225°，兩顆眼睛在左右、一顆在下，
// 再配合「沿對角線鏡像」的願望，看起來就是左右對稱的圖騰。
export const FRAMES = {
  square: { name: '方形', turn: 0, mirror: false },
  circle: { name: '圓形', turn: 0, mirror: false },
  diamond: { name: '菱形', turn: 225, mirror: true },
  heart: { name: '愛心', turn: 225, mirror: true },
};

// full：整面鋪滿的造型（彩繪玻璃）要鋪到外框線外面，再用外框把邊緣裁齊
function frameOf(id, n, margin, full, turn = 0) {
  const f = turn ? { ...FRAMES[id], turn } : FRAMES[id], half = n / 2, slack = full ? -0.8 : 0.3;
  if (id === 'circle') {
    const r = half * Math.SQRT2 + 0.9;
    return { ...f, pad: Math.ceil(r - half + (full ? 1 : 0)), inside: (x, y) => Math.hypot(x - half, y - half) < r - slack, view: 2 * (r + margin), cx: half, cy: half, radius: r };
  }
  if (id === 'heart') {
    // 正方形轉 45° + 兩個以邊長為直徑的半圓 = 數學上剛好是一顆愛心
    const inside = (x, y) => (x >= n && Math.hypot(x - n, y - half) < half - slack) || (y >= n && Math.hypot(x - half, y - n) < half - slack);
    const wide = n * (Math.SQRT1_2 + 1), tall = n * (Math.SQRT2 / 2 + 1 / Math.SQRT2 / 2 + 0.5);
    // 重心：愛心在菱形中心之上多出一截
    const top = n * (Math.SQRT1_2 / 2 + 0.5), bottom = n * Math.SQRT1_2, shift = (top - bottom) / 2;
    const k = shift / Math.SQRT2;
    return { ...f, pad: Math.ceil(half + (full ? 1 : 0)), inside, view: Math.max(wide, tall) + margin * 2, cx: half + k, cy: half + k };
  }
  if (id === 'diamond') return { ...f, pad: 0, inside: () => false, view: n * Math.SQRT2 + margin * 2, cx: half, cy: half };
  return { ...f, pad: 0, inside: () => false, view: n + margin * 2, cx: half, cy: half };
}

// ── 配色：把色相清單依「膽量」換算成實際色碼 ─────────────────
// 膽量越高，深色越亮、底色越濃，兩者的明暗差越小（越漂亮、也越難掃）
export function inks(p, t, sample = null) {
  const deep = lerp(0.2, 0.5, t), pale = lerp(0.965, 0.86, t), rich = 1 + 1.5 * t;   // 底色越暗就越鮮豔，才不會髒
  // 第 i 個深色：[色相, 鮮豔度, 明暗微調]。編號 1000 以上 = 直接拿照片在那一格的顏色
  const ink = i => (i >= 1000 && sample ? sample(i - 1000) : p.dark[((i % p.dark.length) + p.dark.length) % p.dark.length]);
  const wash = i => (i >= 1000 && sample ? sample(i - 1000) : p.tint[((i % p.tint.length) + p.tint.length) % p.tint.length]);
  const [lh, lc, ld = 0] = p.light;
  // 本來就很深的顏色（墨、海軍藍）膽量拉高也不准變灰，所以往深的微調會跟著膽量放大
  const sink = e => (e < 0 ? e * (1 + 1.2 * t) : e);
  const shade = (i, d = 0) => { const [h, c, e = 0] = ink(i); return tone(h, c, clamp(deep + sink(e) + d, 0.03, 0.66)); };
  return {
    deep, pale, count: p.dark.length, tints: p.tint.length,
    dark: shade,
    // 同一個色相，再深一點／再亮一點（可以亮到屬於淺色，給高光用）
    shade: (i, d) => { const [h, c, e = 0] = ink(i); return tone(h, c, clamp(deep + sink(e) + d, 0.03, 0.98)); },
    // 漸層也只用同一個顏色：從深一點到亮一點
    sweep: [shade(0, -0.05), shade(0, 0.05)],
    light: tone(lh, lc * rich, clamp(pale + ld, 0, 0.995)),
    // 淺色層的裝飾：比底色濃，但仍然算「淺」，掃描器看不到
    tint: (i, d = 0.06) => { const [h, c, , e = 0] = wash(i); return tone(h, c * (1 + t * 0.6), clamp(pale - d + e, 0, 0.99)); },
    // 鋪滿整面的淺色塊（彩繪玻璃）：底色的深淺變化；照片上色時跟著照片
    wash: (i, d = 0.06) => { const photo = i >= 1000 && sample, [h, c, , e = 0] = photo ? ink(i) : wash(0); return tone(h, photo ? c * 0.62 : c * (1 + t * 0.6), clamp(pale - d + e, 0.7, 0.99)); },
    // 立體物件的側面：底色的陰影，d 是比底色暗多少；照片上色時跟著照片
    wall: (i, d) => { const photo = i >= 1000 && sample, [h, c] = photo ? ink(i) : wash(0); return tone(h, photo ? c * 0.8 : c * (0.7 + t * 0.3), clamp(pale - d, 0, 0.98)); },
    white: tone(lh, Math.min(lc, 0.02), 0.985),
  };
}

// ── 版本挑選 ─────────────────────────────────────────────────
// 自由度夠用的最小版本；格子越少，手機越好掃
function pickVersion(text, frame, style, pictorial) {
  const plain = !style.plan && !frame.mirror && !pictorial, least = pictorial ? 6 : 0, ecl = plain && style.ecl ? style.ecl : 'L', from = Math.max(style.min || 0, least);
  const need = v => (plain ? 0 : sizeOf(v) ** 2 * (frame.mirror || pictorial ? 0.4 : 0.34));
  let fits = 0;
  for (let v = 2; v <= 40; v++) {
    const free = freedom(text, v, ecl);
    if (free < 0) continue;
    fits ||= v;
    if (v >= from && free >= need(v)) return { version: v, ecl };
  }
  return fits ? { version: Math.max(fits, from), ecl } : null;
}

// ── 主流程 ───────────────────────────────────────────────────
// logo：asLogo() 的結果，放正中間；photo：asPhoto() 的結果，整張圖融進 QR
export function compose(o) {
  const { text, style, frame = 'square', logo = null, photo = null } = o;
  const first = o.version ? { version: o.version, ecl: o.ecl || 'L' } : pickVersion(text, FRAMES[frame], style, !!photo);
  if (!first) throw new Error('too-long');
  return finish(o, arrange(o, logo && !o.version ? roomFor(o, first) : first));
}

// 有 logo：把「格子多寡 × 容錯 × 要不要轉 90°」都試一遍，挑最耐得住這個 logo 的
//   spare  蓋掉之後還剩多少糾錯能力（實測剩 3% 以上就幾乎不影響掃描）
//   轉 90° 網址的資料固定排在右側，改不動；橫長的字標會壓到它，整張轉個方向就閃開了
function roomFor(o, first) {
  const key = [o.text, o.frame, first.version, !!o.style.ground].join('|'), { picks, ratio } = o.logo;
  if (!picks.has(key)) {
    let best = null;
    const turns = FRAMES[o.frame].turn || (ratio < 1.35 && ratio > 0.74) ? [0] : [0, 90];
    for (let v = Math.max(2, first.version - 1); v <= Math.min(40, first.version + 4); v++) for (const ecl of ['L', 'M', 'Q', 'H']) for (const turn of turns) {
      const free = freedom(o.text, v, ecl), n = sizeOf(v);
      if (free < 0) continue;
      const { damage, hidden } = arrange({ ...o, push: 0.35, seed: 1 }, { version: v, ecl, turn }, true), spare = damage ? damage.spare : 0.1;
      const play = Math.min(1, Math.max(0, free - hidden) / (n * n * 0.4));          // 剩下多少自由度可以拿去湊造型
      const score = (spare < 0 ? spare * 30 : Math.min(spare, 0.03) * 15) + play * 0.2 - (v - first.version) * 0.045 - (turn ? 0.05 : 0);
      if (!best || score > best.score) best = { version: v, ecl, turn, score };
    }
    if (picks.size > 80) picks.clear();
    picks.set(key, best);
  }
  return picks.get(key);
}

// 排格子：決定每一格深或淺（還沒開始畫）
function arrange({ text, style, palette, frame = 'square', push = 0.35, seed = 1, margin = null, logo = null, photo = null }, pick, trial = false) {
  const n = sizeOf(pick.version), L = layout(pick.version), gap = margin ?? (photo ? 2.4 : lerp(3, 2, push));
  const F = frameOf(frame, n, gap, style.full, pick.turn), pad = F.pad, G = n + pad * 2, mirror = F.mirror && !photo;   // 照片不會左右對稱，就不湊鏡像了

  // 可用格子：QR 本體 + 外框裡的裝飾格（裝飾格掃描器不看，但眼睛旁邊要留白）
  const val = new Int8Array(G * G).fill(-1), idx = (x, y) => (y + pad) * G + x + pad, bare = new Set();
  const inQR = (x, y) => x >= 0 && y >= 0 && x < n && y < n;
  const nearEye = (x, y) => [[0, 0], [n - 7, 0], [0, n - 7]].some(([ex, ey]) => x >= ex - 1 && x <= ex + 7 && y >= ey - 1 && y <= ey + 7);
  for (let y = -pad; y < n + pad; y++) for (let x = -pad; x < n + pad; x++)
    if (inQR(x, y) || F.inside(x + 0.5, y + 0.5)) val[idx(x, y)] = 0;

  const turn = F.turn * Math.PI / 180, cos = Math.cos(turn), sin = Math.sin(turn);
  const s = {
    n, pad, G, seed, t: push, frame, mirror, turn: F.turn, aligns: L.aligns, F, photo,
    rand: rng(seed * 7919 + 13),
    has: (x, y) => x >= -pad && y >= -pad && x < n + pad && y < n + pad && val[idx(x, y)] >= 0,
    get: (x, y) => (x >= -pad && y >= -pad && x < n + pad && y < n + pad ? val[idx(x, y)] : -1),
    dark: (x, y) => s.get(x, y) === 1,
    kind: (x, y) => (inQR(x, y) ? L.kind[y * n + x] : -1),
    free: (x, y) => s.has(x, y) && (inQR(x, y) ? L.kind[y * n + x] === KIND.DATA || L.kind[y * n + x] === KIND.REST : !nearEye(x, y)),
    inQR, nearEye,
    eyes: [[3.5, 3.5], [n - 3.5, 3.5], [3.5, n - 3.5]],
    // logo 蓋到的格子（含周圍一小圈淨空）
    bare: (x, y) => bare.has(idx(x, y)),
    // 眼睛和對位點由造型另外畫，logo 周圍要淨空：一般格子都要跳過
    special: (x, y) => { const k = s.kind(x, y); return k === KIND.FINDER || k === KIND.ALIGN || bare.has(idx(x, y)); },
    // 跟格子綁定的亂數；鏡像外框時左右兩邊拿到同一個值
    rnd: (x, y, k = 0) => (mirror && y > x ? hash(y, x, seed * 31 + k) : hash(x, y, seed * 31 + k)),
    // 這一格該用第幾號顏色：平常就是造型自己挑的，照片上色時換成照片在這格的顏色
    hue: (x, y, i) => i,
    // 螢幕的「上」在 QR 座標裡是哪個方向
    spin: -turn,
    turnTo: (dx, dy) => [dx * cos + dy * sin, -dx * sin + dy * cos],
    // 這一格有多孤單：周圍跟它顏色相反的格子越多越孤單（0～12，緊鄰的算兩份）
    alone: (x, y) => { const me = s.get(x, y); let k = 0; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) if ((i || j) && s.get(x + i, y + j) === 1 - me) k += i && j ? 1 : 2; return k; },
    // QR 座標（格）和版面座標（格，左上角是 0）互換
    toView: (x, y) => [F.view / 2 + (x - F.cx) * cos - (y - F.cy) * sin, F.view / 2 + (x - F.cx) * sin + (y - F.cy) * cos],
    fromView: (u, v) => { const a = u - F.view / 2, b = v - F.view / 2; return [F.cx + a * cos + b * sin, F.cy - a * sin + b * cos]; },
  };
  // 外框的輪廓線（夜空的天空、玻璃的裁切邊、照片的裁切邊都用它）
  s.outline = (r = [0, 0, 0, 0]) => {
    if (frame === 'circle') return circle(n / 2, n / 2, F.radius);
    if (frame === 'heart') return rect(0, 0, n, n, [r[0], 0, 0, 0]) + circle(n, n / 2, n / 2) + circle(n / 2, n, n / 2);
    return rect(0, 0, n, n, r);
  };
  let sample = null;
  if (photo) {
    s.grid = photo.grid(s);
    if (!style.photo) {
      s.hue = (x, y) => { const X = Math.floor(x), Y = Math.floor(y); return s.has(X, Y) ? 1000 + idx(X, Y) : 0; };
      // 照片亮的地方，深色格跟著亮一點；但孤零零的一格最容易被掃描器漏看，就不准它變淡
      sample = i => {
        const x = (i % G) - pad, y = Math.floor(i / G) - pad, q = s.grid.at(x, y);
        if (!q) return palette.dark[0];
        q.lch ||= hexToLch(toHex(q.rgb));
        const lift = (q.y - 0.5) * 0.18, lone = s.get(x, y) === 1 && s.alone(x, y) >= 5;
        return [q.lch[2], Math.min(0.24, q.lch[1] * 1.25), lone ? Math.min(0, lift) - 0.03 : lift, (q.y - 0.7) * 0.15];
      };
    }
  }
  s.pal = inks(palette, push, sample);

  // 願望：logo 最優先，再來是造型指定的大圖案、鏡像對稱，最後是點綴
  const wants = [], extra = new Map(), covered = [];
  const want = (x, y, v, w = 1) => {
    if (!s.has(x, y)) return;
    if (inQR(x, y)) wants.push({ a: y * n + x, v, w });
    else if (!nearEye(x, y) && !extra.has(idx(x, y))) extra.set(idx(x, y), v);
  };
  const both = (x, y, v, w) => { want(x, y, v, w); if (mirror && x !== y) want(y, x, v, w); };
  if (logo) {
    // logo 的邊緣跟底色太接近會看不見：外面加一圈貼紙邊
    const ground = style.ground ? 1 : 0, clash = Math.abs(logo.edge - (ground ? s.pal.deep : s.pal.pale)) < 0.24;
    const sheet = clash ? logo.sticker(ground ? s.pal.light : s.pal.dark(0)) : logo, art = sheet.prepare(n);
    const [u0, v0] = s.toView(n / 2, n / 2), cut = (s.pal.deep + s.pal.pale) / 2;
    s.logo = { w: art.w, h: art.h, u: u0, v: v0, href: sheet.href };
    const spots = [], bright = ground ? s.pal.deep : s.pal.pale;
    for (let y = -pad; y < n + pad; y++) for (let x = -pad; x < n + pad; x++) {
      if (!s.has(x, y)) continue;
      const k = s.kind(x, y);
      if (k === KIND.FINDER || k === KIND.GAP) continue;
      const [u, v] = s.toView(x + 0.5, y + 0.5), p = [u - u0, v - v0];
      if (Math.abs(p[0]) > art.w / 2 + 1.5 || Math.abs(p[1]) > art.h / 2 + 1.5 || !art.near(...p)) continue;
      // 邊緣的格子是 logo 和底色混在一起，太接近分界線的就記成「看不準」
      const q = art.look(...p), seen = q.cover * q.luma + (1 - q.cover) * bright;
      spots.push([x, y, seen < cut ? 1 : 0, Math.hypot(...p), Math.abs(seen - cut) < 0.13]);
    }
    spots.sort((a, b) => a[4] - b[4] || a[3] - b[3]);
    for (const [x, y, v, , vague] of spots) { want(x, y, v, vague ? 3 : 6); bare.add(idx(x, y)); if (inQR(x, y)) covered.push([y * n + x, vague ? -1 : v]); }
  }
  let plan = [];
  if (photo) {
    // 照片哪裡暗，就盡量讓那裡的格子是深色；明暗越分明的地方越優先
    for (let y = -pad; y < n + pad; y++) for (let x = -pad; x < n + pad; x++) {
      if (!s.free(x, y) || bare.has(idx(x, y))) continue;
      const q = s.grid.at(x, y), d = style.photo ? q.around - q.y : 0.52 - q.y;
      plan.push({ x, y, v: d > 0 ? 1 : 0, f: Math.abs(d) });
    }
    plan.sort((a, b) => b.f - a.f);
  } else if (style.plan && !trial) plan = style.plan(s).filter(p => !bare.has(idx(p.x, p.y)));
  for (const p of plan) if (p.must) both(p.x, p.y, p.v, 2);
  if (mirror && !trial) for (let y = 0; y < n; y++) for (let x = y + 1; x < n; x++) if (!bare.has(idx(x, y))) wants.push({ a: y * n + x, b: x * n + y, w: 1 });
  for (const p of plan) if (!p.must) both(p.x, p.y, p.v, 1);

  const qr = build({ text, version: pick.version, ecl: pick.ecl, wants, mask: trial ? 3 : -1, noise: rng(seed * 104729 + 5) });
  const read = qr.modules.slice();
  for (const [m, v] of covered) read[m] = v;
  return { s, qr, val, idx, extra, bare, hidden: covered.length, damage: covered.length ? qr.damage(read) : null };
}

// 上色、畫圖
function finish({ style, logo, photo, seed = 1, fine = 480 }, { s, qr, val, idx, extra, bare, damage }) {
  const { n, pad, F, pal } = s, V = Math.round(F.view * U), c = V / 2, ax = Math.round(F.cx * U), ay = Math.round(F.cy * U);
  for (let y = -pad; y < n + pad; y++) for (let x = -pad; x < n + pad; x++) {
    if (!s.has(x, y)) continue;
    const i = idx(x, y);
    val[i] = bare.has(i) ? (style.ground ? 1 : 0) : s.inQR(x, y) ? qr.modules[y * n + x] : s.nearEye(x, y) ? 0 : extra.has(i) ? extra.get(i) : s.rnd(x, y, 99) < 0.5 ? 1 : 0;
  }
  const place = `translate(${c} ${c}) rotate(${F.turn}) translate(${-ax} ${-ay})`, back = `translate(${ax} ${ay}) rotate(${-F.turn}) translate(${-c} ${-c})`;
  // 照片沖成「整張都算深」或「整張都算淺」兩種版本，造型挑一種來用
  const tones = {
    deep: { low: pal.deep - 0.09, high: pal.deep + 0.09, detail: 0.22, rich: 1.25 },
    pale: { low: pal.pale - 0.07, high: Math.min(0.985, pal.pale + 0.03), detail: 0.14, rich: 1.5 },
  };
  s.picture = (kind, inView = false) => `<image width="${V}" height="${V}"${inView ? '' : ` transform="${back}"`} xlink:href="${photo.print(s, tones[kind] || kind, fine)}"/>`;
  const out = style.draw(s), defs = [out.defs || ''], bed = new Layer();
  let under = out.under || '', over = '';
  if (photo && !style.photo) {
    // 造型底下墊一張照片：淺底造型墊淺的，夜空這種深底的墊深的
    const clip = F.turn || s.frame !== 'square' || style.ground;
    if (clip) defs.push(`<clipPath id="shape"><path transform="${place}" d="${s.outline(style.ground ? [2.6, 2.6, 1.6, 2.6] : undefined)}"/></clipPath>`);
    under = `<g${clip ? ' clip-path="url(#shape)"' : ''}>${s.picture(style.ground ? 'deep' : 'pale', true)}</g>`;
    // 陷在一片深色裡的孤單淺格，也要提亮，不然一模糊就被吃掉
    if (!style.ground) for (let y = -pad; y < n + pad; y++) for (let x = -pad; x < n + pad; x++)
      if (s.get(x, y) === 0 && !s.special(x, y) && !s.nearEye(x, y) && s.alone(x, y) >= 5) bed.add(toHex(relight(s.grid.at(x, y).rgb, Math.min(0.985, pal.pale + 0.03), 1.5)), rect(x - 0.03, y - 0.03, 1.06, 1.06, 0.3));
    // 花、星星、針線這種細碎的造型，成片聚在一起時縫隙太多：先墊一層同色的底
    if (style.thin) for (let y = -pad; y < n + pad; y++) for (let x = -pad; x < n + pad; x++) {
      if (s.get(x, y) !== (style.ground ? 0 : 1) || s.special(x, y) || (style.ground && s.kind(x, y) === KIND.GAP)) continue;
      const c = s.hue(x, y, 0);
      bed.add(style.ground ? pal.tint(c, style.thin) : pal.shade(c, style.thin), rect(x + 0.05, y + 0.05, 0.9, 0.9, 0.2));
    }
  }
  if (logo) {
    const { w, h, u, v } = s.logo, R = q => Math.round(q * U);
    over = `<image x="${R(u - w / 2)}" y="${R(v - h / 2)}" width="${R(w)}" height="${R(h)}" preserveAspectRatio="none" xlink:href="${s.logo.href(fine)}"/>`;
  }
  return {
    qr, scene: s, view: V, damage, seed, background: out.background || pal.light,
    place: { turn: F.turn, cx: F.cx, cy: F.cy, view: F.view },
    defs: defs.join('').replaceAll('{place}', place),
    body: `${under}<g transform="${place}">${bed}${out.body}</g>${over}`,
  };
}

export function toSVG(work, { size = 0, transparent = false } = {}) {
  const V = work.view, dim = size ? ` width="${size}" height="${size}"` : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${V} ${V}"${dim}>` +
    (work.defs ? `<defs>${work.defs}</defs>` : '') +
    (transparent ? '' : `<rect width="${V}" height="${V}" fill="${work.background}"/>`) + work.body + '</svg>';
}
