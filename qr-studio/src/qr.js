// ─────────────────────────────────────────────────────────────
// QR 編碼核心
//
// 標準 QR Code（Model 2）以外，多做一件事：「指定格子」。
//
// 網址只用掉一部分容量，「結束」記號後面的補位內容掃描器一律不讀。
// 那些補位可以任意改，錯誤更正碼也跟著重算，所以整張仍然是零錯誤的 QR，
// 但是哪一格深、哪一格淺，有一大半可以由造型來決定。
//
// 數學上是一組 0/1 聯立方程式（每一格 = 補位的某個 XOR 組合），
// 用高斯消去法解，先提出的願望優先滿足。八種遮罩同時算，最後挑最合的那種。
// ─────────────────────────────────────────────────────────────

// 每個版本、每種容錯等級的「每塊更正碼數」與「分幾塊」（ISO/IEC 18004 表 9）
const ECC_PER_BLOCK = {
  L: [0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  M: [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
  Q: [0, 13, 22, 18, 26, 18, 24, 18, 22, 20, 24, 28, 26, 24, 20, 30, 24, 28, 28, 26, 30, 28, 30, 30, 30, 30, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  H: [0, 17, 28, 22, 16, 22, 28, 26, 26, 24, 28, 24, 28, 22, 24, 24, 30, 28, 28, 26, 28, 30, 24, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
};
const NUM_BLOCKS = {
  L: [0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  M: [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
  Q: [0, 1, 1, 2, 2, 4, 4, 6, 6, 8, 8, 8, 10, 12, 16, 12, 17, 16, 18, 21, 20, 23, 23, 25, 27, 29, 34, 34, 35, 38, 40, 43, 45, 48, 51, 53, 56, 59, 62, 65, 68],
  H: [0, 1, 1, 2, 4, 4, 4, 5, 6, 8, 8, 11, 11, 16, 16, 18, 16, 19, 21, 25, 25, 25, 34, 30, 32, 35, 37, 40, 42, 45, 48, 51, 54, 57, 60, 63, 66, 70, 74, 77, 81],
};
const FORMAT_LEVEL = { L: 1, M: 0, Q: 3, H: 2 };

// 每一格的身分
export const KIND = { DATA: 0, FINDER: 1, GAP: 2, TIMING: 3, ALIGN: 4, FORMAT: 5, VERSION: 6, REST: 7 };

// ── GF(256) ──────────────────────────────────────────────────
const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = EXP[i + 255] = x;
  LOG[x] = i;
  x = (x << 1) ^ (x & 128 ? 0x11d : 0);
}
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

const generators = new Map();
function generator(degree) {
  if (!generators.has(degree)) {
    let g = [1];
    for (let i = 0; i < degree; i++) {
      const next = new Array(g.length + 1).fill(0);
      g.forEach((c, j) => { next[j] ^= c; next[j + 1] ^= mul(c, EXP[i]); });
      g = next;
    }
    generators.set(degree, g);
  }
  return generators.get(degree);
}

function parity(data, degree) {
  const g = generator(degree), rem = new Uint8Array(degree);
  for (const byte of data) {
    const f = byte ^ rem[0];
    rem.copyWithin(0, 1);
    rem[degree - 1] = 0;
    if (f) for (let j = 0; j < degree; j++) rem[j] ^= mul(g[j + 1], f);
  }
  return rem;
}

// ── 版本資訊 ─────────────────────────────────────────────────
export const sizeOf = version => version * 4 + 17;

function rawModules(v) {
  let n = (16 * v + 128) * v + 64;
  if (v >= 2) {
    const a = Math.floor(v / 7) + 2;
    n -= (25 * a - 10) * a - 55;
    if (v >= 7) n -= 36;
  }
  return n;
}

export const dataCodewords = (v, ecl) =>
  Math.floor(rawModules(v) / 8) - ECC_PER_BLOCK[ecl][v] * NUM_BLOCKS[ecl][v];

function alignCenters(v) {
  if (v === 1) return [];
  const count = Math.floor(v / 7) + 2, size = sizeOf(v);
  const step = v === 32 ? 26 : Math.ceil((v * 4 + 4) / (count * 2 - 2)) * 2;
  const out = [6];
  for (let p = size - 7; out.length < count; p -= step) out.splice(1, 0, p);
  return out;
}

const MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

function formatBits(ecl, mask) {
  const data = (FORMAT_LEVEL[ecl] << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  return ((data << 10) | rem) ^ 0x5412;
}

// 固定圖案、資料格順序（只跟版本有關，算一次就快取）
const layouts = new Map();
export function layout(version) {
  if (layouts.has(version)) return layouts.get(version);
  const n = sizeOf(version);
  const kind = new Uint8Array(n * n);
  const fixed = new Uint8Array(n * n);
  const formatAt = [];                 // [格子, 第幾個格式位元]
  const put = (x, y, k, v) => { kind[y * n + x] = k; fixed[y * n + x] = v ? 1 : 0; };

  for (let i = 0; i < n; i++) {
    put(6, i, KIND.TIMING, i % 2 === 0);
    put(i, 6, KIND.TIMING, i % 2 === 0);
  }
  for (const [cx, cy] of [[3, 3], [n - 4, 3], [3, n - 4]]) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx, y = cy + dy, d = Math.max(Math.abs(dx), Math.abs(dy));
      if (x >= 0 && y >= 0 && x < n && y < n) put(x, y, d === 4 ? KIND.GAP : KIND.FINDER, d !== 2 && d !== 4);
    }
  }
  const centers = alignCenters(version), last = centers.length - 1;
  const aligns = [];
  centers.forEach((cy, i) => centers.forEach((cx, j) => {
    if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
    aligns.push([cx, cy]);
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++)
      put(cx + dx, cy + dy, KIND.ALIGN, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }));

  const fmt = (x, y, bit) => { put(x, y, KIND.FORMAT, 0); formatAt.push([y * n + x, bit]); };
  for (let i = 0; i <= 5; i++) fmt(8, i, i);
  fmt(8, 7, 6); fmt(8, 8, 7); fmt(7, 8, 8);
  for (let i = 9; i < 15; i++) fmt(14 - i, 8, i);
  for (let i = 0; i < 8; i++) fmt(n - 1 - i, 8, i);
  for (let i = 8; i < 15; i++) fmt(8, n - 15 + i, i);
  put(8, n - 8, KIND.FORMAT, 1);

  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const a = n - 11 + (i % 3), b = Math.floor(i / 3), on = (bits >>> i) & 1;
      put(a, b, KIND.VERSION, on);
      put(b, a, KIND.VERSION, on);
    }
  }

  const order = [];
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let k = 0; k < n; k++) for (let j = 0; j < 2; j++) {
      const x = right - j, y = ((right + 1) & 2) === 0 ? n - 1 - k : k;
      if (kind[y * n + x] === KIND.DATA) order.push(y * n + x);
    }
  }
  const usable = Math.floor(order.length / 8) * 8;
  for (let i = usable; i < order.length; i++) kind[order[i]] = KIND.REST;

  const out = { version, n, kind, fixed, formatAt, order, usable, aligns };
  layouts.set(version, out);
  return out;
}

// ── 把文字變成位元 ───────────────────────────────────────────
const ALNUM = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';

function encodeText(text) {
  if (/^\d+$/.test(text)) return { mode: 1, count: text.length, lens: [10, 12, 14], bits: digits(text) };
  if ([...text].every(ch => ALNUM.includes(ch))) return { mode: 2, count: text.length, lens: [9, 11, 13], bits: alnum(text) };
  const bytes = new TextEncoder().encode(text), bits = [];
  for (const b of bytes) push(bits, b, 8);
  return { mode: 4, count: bytes.length, lens: [8, 16, 16], bits };
}
const push = (bits, value, len) => { for (let i = len - 1; i >= 0; i--) bits.push((value >>> i) & 1); };
function digits(t) {
  const bits = [];
  for (let i = 0; i < t.length; i += 3) { const s = t.slice(i, i + 3); push(bits, +s, s.length * 3 + 1); }
  return bits;
}
function alnum(t) {
  const bits = [];
  for (let i = 0; i < t.length; i += 2) {
    if (i + 1 < t.length) push(bits, ALNUM.indexOf(t[i]) * 45 + ALNUM.indexOf(t[i + 1]), 11);
    else push(bits, ALNUM.indexOf(t[i]), 6);
  }
  return bits;
}

function payload(text, version) {
  const e = encodeText(text), bits = [];
  push(bits, e.mode, 4);
  push(bits, e.count, e.lens[version <= 9 ? 0 : version <= 26 ? 1 : 2]);
  return bits.concat(e.bits);
}

// 這段文字在某個版本／容錯等級下，還剩多少位元可以自由支配（負的 = 塞不下）
export function freedom(text, version, ecl) {
  const spare = dataCodewords(version, ecl) * 8 - payload(text, version).length;
  return spare < 0 ? spare : Math.max(0, spare - 4);
}

// 至少要 `need` 個自由位元的最小版本；找不到就回 0
export function smallestVersion(text, ecl, need = 0, from = 1, to = 40) {
  for (let v = from; v <= to; v++) if (freedom(text, v, ecl) >= need) return v;
  return 0;
}

// ── 主程式 ───────────────────────────────────────────────────
// wants：願望清單，越前面越優先。
//   { a, v }       第 a 格要是 v（1 深 / 0 淺）
//   { a, b }       第 a 格要跟第 b 格一樣
//   w 是權重，只影響「八種遮罩挑哪一種」
export function build({ text, version, ecl = 'L', wants = [], mask = -1, noise = null }) {
  const L = layout(version), { n, kind, fixed, order, usable } = L;
  const nEcc = ECC_PER_BLOCK[ecl][version], nBlocks = NUM_BLOCKS[ecl][version];
  const raw = usable / 8, nData = raw - nEcc * nBlocks;
  const bits = payload(text, version);
  if (bits.length > nData * 8) throw new Error('too-long');

  // 標準補位：結束記號、補 0 到整個位元組、0xEC 0x11 交替
  const freeFrom = Math.min(bits.length + 4, nData * 8);
  while (bits.length < freeFrom) bits.push(0);
  while (bits.length % 8) bits.push(0);
  const data = new Uint8Array(nData);
  for (let i = 0; i < bits.length; i++) data[i >> 3] |= bits[i] << (7 - (i & 7));
  for (let i = bits.length / 8, k = 0; i < nData; i++, k++) data[i] = k % 2 ? 0x11 : 0xec;

  // 分塊與交錯順序
  const shortLen = Math.floor(raw / nBlocks), nShort = nBlocks - (raw % nBlocks);
  const blocks = [];
  for (let b = 0, at = 0; b < nBlocks; b++) {
    const len = shortLen - nEcc + (b < nShort ? 0 : 1);
    blocks.push({ start: at, len });
    at += len;
  }
  const where = [];                                   // 交錯後第 i 個位元組 → [塊, 塊內位置]
  for (let i = 0; i <= shortLen - nEcc; i++) blocks.forEach((B, b) => { if (i < B.len) where.push([b, i]); });
  for (let i = 0; i < nEcc; i++) blocks.forEach((B, b) => where.push([b, B.len + i]));

  // 自由變數：結束記號之後的每個位元，加上最後湊不滿一個位元組的零頭格
  const nFree = nData * 8 - freeFrom, nRest = order.length - usable;
  const nVar = nFree + nRest, W = Math.max(1, Math.ceil(nVar / 32));
  const rows = new Uint32Array(order.length * W);     // 每個資料格：由哪些變數 XOR 出來
  const place = new Int32Array(n * n).fill(-1);
  order.forEach((m, i) => { place[m] = i; });

  const eccOf = blocks.map(B => parity(data.subarray(B.start, B.start + B.len), nEcc));
  const blockOf = new Int32Array(nData), inBlock = new Int32Array(nData);
  blocks.forEach((B, b) => { for (let i = 0; i < B.len; i++) { blockOf[B.start + i] = b; inBlock[B.start + i] = i; } });

  // 每個資料位置對更正碼的影響：x^(後面還有幾個) mod g(x)
  const g = generator(nEcc), maxLen = shortLen - nEcc + 1;
  const reach = [Uint8Array.from(g.slice(1))];
  for (let i = 1; i < maxLen; i++) {
    const p = reach[i - 1], q = new Uint8Array(nEcc), f = p[0];
    for (let j = 0; j < nEcc; j++) q[j] = (j + 1 < nEcc ? p[j + 1] : 0) ^ mul(g[j + 1], f);
    reach.push(q);
  }
  const eccMask = blocks.map(() => new Uint32Array(nEcc * 8 * W));
  for (let j = 0; j < nFree; j++) {
    const bit = freeFrom + j, byte = bit >> 3, b = blockOf[byte], r = reach[blocks[b].len - 1 - inBlock[byte]];
    const unit = 128 >> (bit & 7), table = eccMask[b];
    for (let e = 0; e < nEcc; e++) {
      const p = mul(r[e], unit);
      for (let q = 0; q < 8; q++) if (p & (128 >> q)) table[(e * 8 + q) * W + (j >> 5)] |= 1 << (j & 31);
    }
  }

  // base：變數全 0 時每一格的顏色，八種遮罩各佔一個位元
  const base = new Uint8Array(n * n);
  for (let m = 0; m < n * n; m++) if (fixed[m]) base[m] = 255;
  for (const [m, bit] of L.formatAt) for (let k = 0; k < 8; k++) if ((formatBits(ecl, k) >>> bit) & 1) base[m] |= 1 << k;
  const maskByte = new Uint8Array(n * n);
  for (const m of order) for (let k = 0; k < 8; k++) if (MASKS[k](m % n, Math.floor(m / n))) maskByte[m] |= 1 << k;

  order.forEach((m, i) => {
    let bit = 0;
    if (i >= usable) {
      const j = nFree + i - usable;
      rows[i * W + (j >> 5)] |= 1 << (j & 31);
    } else {
      const [b, p] = where[i >> 3], q = i & 7, B = blocks[b];
      if (p < B.len) {
        const d = (B.start + p) * 8 + q;
        bit = (data[d >> 3] >> (7 - q)) & 1;
        const j = d - freeFrom;
        if (j >= 0) rows[i * W + (j >> 5)] |= 1 << (j & 31);
      } else {
        const e = p - B.len;
        bit = (eccOf[b][e] >> (7 - q)) & 1;
        const from = (e * 8 + q) * W;
        rows.set(eccMask[b].subarray(from, from + W), i * W);
      }
    }
    base[m] = (bit ? 255 : 0) ^ maskByte[m];
  });

  // 高斯消去：一條一條把願望放進去
  const pivot = new Int32Array(nVar).fill(-1);
  const store = new Uint32Array(nVar * W), rhs = new Uint8Array(nVar);
  const row = new Uint32Array(W), missed = new Float64Array(8);
  let rank = 0;
  const wish = (a, b, v, w) => {
    let r = base[a] ^ (v ? 255 : 0);
    row.fill(0);
    if (place[a] >= 0) for (let i = 0, o = place[a] * W; i < W; i++) row[i] = rows[o + i];
    if (b >= 0) {
      r ^= base[b];
      if (place[b] >= 0) for (let i = 0, o = place[b] * W; i < W; i++) row[i] ^= rows[o + i];
    }
    for (let i = 0; i < W; i++) {
      while (row[i]) {
        const col = i * 32 + (31 - Math.clz32(row[i] & -row[i])), p = pivot[col];
        if (p < 0) {
          store.set(row, rank * W);
          rhs[rank] = r;
          pivot[col] = rank++;
          return;
        }
        for (let k = i, o = p * W + i; k < W; k++, o++) row[k] ^= store[o];
        r ^= rhs[p];
      }
    }
    if (r) for (let k = 0; k < 8; k++) if (r & (1 << k)) missed[k] += w;
  };
  for (const q of wants) wish(q.a, q.b ?? -1, q.v ?? 0, q.w ?? 1);

  // 挑遮罩
  let best = mask;
  if (best < 0 && wants.length) { best = 0; for (let k = 1; k < 8; k++) if (missed[k] < missed[best]) best = k; }

  const solve = k => {
    const x = new Uint32Array(W);
    if (noise) for (let j = 0; j < nVar; j++) if (pivot[j] < 0 && noise() < 0.5) x[j >> 5] |= 1 << (j & 31);
    for (let col = nVar - 1; col >= 0; col--) {
      const p = pivot[col];
      if (p < 0) continue;
      let s = (rhs[p] >> k) & 1;
      for (let i = col >> 5, o = p * W + i; i < W; i++, o++) {
        let t = store[o] & x[i];
        t ^= t >>> 16; t ^= t >>> 8; t ^= t >>> 4; t ^= t >>> 2; t ^= t >>> 1;
        s ^= t & 1;
      }
      if (s) x[col >> 5] |= 1 << (col & 31);
    }
    const out = new Uint8Array(n * n);
    for (let m = 0; m < n * n; m++) {
      let v = (base[m] >> k) & 1;
      if (place[m] >= 0) {
        let t = 0;
        for (let i = 0, o = place[m] * W; i < W; i++, o++) t ^= rows[o] & x[i];
        t ^= t >>> 16; t ^= t >>> 8; t ^= t >>> 4; t ^= t >>> 2; t ^= t >>> 1;
        v ^= t & 1;
      }
      out[m] = v;
    }
    return out;
  };

  let modules;
  if (best < 0) {
    let low = Infinity;
    for (let k = 0; k < 8; k++) { const t = solve(k), p = penalty(t, n); if (p < low) { low = p; best = k; modules = t; } }
  } else modules = solve(best);

  return {
    text, version, n, ecl, mask: best, modules, kind, aligns: L.aligns,
    free: nVar, rank, missed: missed[best] || 0,
    // 檢查用：某張「讀到的格子」跟正解比，每一塊壞了幾個位元組 / 最多能壞幾個
    damage(read) {
      // 糾錯是一組一組算的：每組最多救 limit 個字。read 給 -1 代表「看不準」，算半個錯
      const limit = Math.floor(nEcc / 2), hurt = blocks.map(() => 0), size = blocks.map(() => 0);
      for (let c = 0; c * 8 < usable; c++) {
        let bad = 0;
        for (let i = c * 8; i < c * 8 + 8 && i < usable; i++) { const v = read[order[i]]; if (v < 0) bad = Math.max(bad, 0.5); else if (v !== modules[order[i]]) bad = 1; }
        hurt[where[c][0]] += bad; size[where[c][0]]++;
      }
      return { worst: Math.max(...hurt) / limit, blocks: hurt, limit, spare: Math.min(...hurt.map((h, i) => (limit - h) / size[i])) };
    },
  };
}

// 標準的遮罩評分（沒有任何願望時才用得到）
function penalty(m, n) {
  let score = 0, dark = 0;
  const line = get => {
    for (let a = 0; a < n; a++) {
      let run = 1;
      for (let b = 1; b <= n; b++) {
        if (b < n && get(a, b) === get(a, b - 1)) run++;
        else { if (run >= 5) score += run - 2; run = 1; }
      }
      for (let b = 0; b + 11 <= n; b++) {
        let p = 0;
        for (let k = 0; k < 11; k++) p = (p << 1) | get(a, b + k);
        if (p === 0b10111010000 || p === 0b00001011101) score += 40;
      }
    }
  };
  line((a, b) => m[a * n + b]);
  line((a, b) => m[b * n + a]);
  for (let y = 0; y < n - 1; y++) for (let x = 0; x < n - 1; x++) {
    const v = m[y * n + x];
    if (v === m[y * n + x + 1] && v === m[(y + 1) * n + x] && v === m[(y + 1) * n + x + 1]) score += 3;
  }
  for (const v of m) dark += v;
  return score + Math.floor(Math.abs(dark / (n * n) - 0.5) * 20) * 10;
}
