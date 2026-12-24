// ─────────────────────────────────────────────────────────────
// 介面：把使用者的選擇變成一張圖，畫完立刻送考，再把成績畫回拉桿上
// ─────────────────────────────────────────────────────────────
import { STYLES, PHOTO, styleOf } from './styles.js';
import { PALETTES, paletteOf } from './palettes.js';
import { FRAMES, compose, toSVG, inks } from './compose.js';
import { readPicture, asLogo, asPhoto } from './art.js';
import { examine, paint, verify } from './scan.js';
import { tone, clamp, lerp, fromHex, hexToLch, lumaOf } from './draw.js';

const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const icon = id => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', `#${id}`); s.append(u); return s; };
const wait = ms => new Promise(r => setTimeout(r, ms));
const HOME = 'https://bay-design-tools.vercel.app/';

// ── 狀態 ─────────────────────────────────────────────────────
// palette、frame 是空字串 = 原味（用造型自己最搭的那組）
const state = { text: HOME, style: 'garden', palette: '', frame: '', push: 0.35, seed: 1, custom: ['#1f3fbf', '#ffe3ea'], use: 'logo', size: 0.3, cut: true, crop: { x: 0.5, y: 0.5, zoom: 1 }, px: 1024, own: 1500, clear: false };
const SAVE = ['text', 'style', 'palette', 'frame', 'push', 'seed', 'custom', 'px', 'own', 'clear'];
try {
  const old = JSON.parse(localStorage.getItem('qr-studio') || '{}');
  // 舊版存的東西可能已經不存在（例如換掉的配色），不合的就用預設
  const fits = { style: v => STYLES.some(s => s.id === v), palette: v => !v || v === 'custom' || PALETTES.some(p => p.id === v), frame: v => !v || v in FRAMES, custom: v => v.length === 2 };
  for (const k of SAVE) if (k in old && typeof old[k] === typeof state[k] && (!fits[k] || fits[k](old[k]))) state[k] = old[k];
} catch { /* 瀏覽器不給存就算了 */ }
let picture = null, logo = null, photo = null;

const keep = () => { try { localStorage.setItem('qr-studio', JSON.stringify(Object.fromEntries(SAVE.map(k => [k, state[k]])))); } catch { /* 同上 */ } };

// 自選色：深色挑得夠深、底色挑得夠淺就照用；不夠的自動調到掃得到
// 下面的數字是把 inks() 在膽量 35 的算式倒過來，這樣挑什麼顏色，畫面上就是什麼顏色
function customPalette() {
  const [[, c, h], [, lc, lh]] = state.custom.map(hexToLch), [deep, pale] = state.custom.map(q => lumaOf(fromHex(q)));
  return { id: 'custom', name: '自選', dark: [[h, c, clamp((deep - 0.305) / 1.42, -0.2, 0)]], light: [lh, lc / 1.525, clamp(pale - 0.928, -0.06, 0.07)], tint: [[lh, lc + 0.012]] };
}
const paletteFor = style => (state.palette === 'custom' ? customPalette() : paletteOf(state.palette || style.palette));
const frameFor = style => state.frame || style.frame;
const recipe = (style = styleOf(state.style), more = {}) => ({ text: state.text, style, palette: paletteFor(style), frame: frameFor(style), push: state.push, seed: state.seed, logo, photo, ...more });
// 除了膽量以外的一切：這串沒變，成績曲線就不用重考
const lookKey = () => [state.text, state.style, state.palette, state.palette === 'custom' ? state.custom.join() : '', state.frame, state.seed, artKey()].join('|');
const artKey = () => (logo ? `logo${picture.id},${state.size},${state.cut}` : photo ? `photo${picture.id},${Object.values(state.crop).map(v => v.toFixed(3))}` : '');

// ── 舞台 ─────────────────────────────────────────────────────
const stage = $('stage');
let work = null, queued = false, popping = false, dragging = false;
function draw(pop = false) {
  popping ||= pop;
  if (queued) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; render(); });
}
function render() {
  const say = $('textNote');
  if (!state.text.trim()) return stop('先貼一個網址，或打一段字');
  try {
    work = compose(recipe(undefined, { fine: dragging ? 320 : 640 }));
  } catch (e) {
    if (e.message === 'too-long') return stop('內容太長，QR 塞不下了，刪短一點');
    console.error(e);
    return stop('這個組合畫不出來，換一個造型試試');
  }
  $('text').classList.remove('bad');
  stage.classList.remove('off');
  say.textContent = `${[...state.text].length} 個字，${work.qr.n} × ${work.qr.n} 格${work.qr.n > 53 ? '。內容越短，格子越大越好掃' : ''}`;
  stage.innerHTML = toSVG(work, { transparent: state.clear });
  stage.classList.toggle('clear', state.clear);
  if (popping) { stage.classList.remove('pop'); void stage.offsetWidth; stage.classList.add('pop'); popping = false; }
  skin();
  keep();
  later();
}
function stop(message) {
  work = null;
  $('text').classList.add('bad');
  $('textNote').textContent = message;
  stage.classList.add('off');
  verdict(null);
  cancel();
}

// 整頁換色：底色 = 作品的底色，字和按鈕 = 作品最深的那個色相
function skin() {
  const p = paletteFor(styleOf(state.style)), [h, c] = p.dark[0], css = document.documentElement.style, now = inks(p, state.push);
  css.setProperty('--ground', now.light);
  css.setProperty('--paper', tone(p.light[0], Math.min(0.02, p.light[1]), 0.985));
  css.setProperty('--ink', tone(h, Math.min(0.07, c * 0.5), 0.13));
  css.setProperty('--accent', inks(p, 0.2).dark(0));
}

// ── 送考 ─────────────────────────────────────────────────────
// 停手一下子才開始；一有新動作，還沒考完的就作廢
let round = 0, timer = 0, curve = { key: '', marks: [] };
const STOPS = Array.from({ length: 11 }, (_, i) => i / 10);
const cancel = () => { round++; clearTimeout(timer); };
function later() {
  cancel();
  const mine = round;
  if (lookKey() !== curve.key) $('push').style.setProperty('--heat', '');
  timer = setTimeout(async () => {
    try {
      const g = await examine(compose(recipe(undefined, { fine: 400 })), { thumbs: true });
      if (mine !== round) return;
      verdict(g); film(g.results);
      await wall(mine);
      if (mine === round) await sweep(mine);
    } catch (e) { if (mine === round) { console.error(e); verdict(null); } }
  }, dragging ? 400 : 160);
}

const WORDS = { steady: '穩', edge: '極限', fail: '太超過' };
function verdict(g) {
  const v = $('verdict');
  v.dataset.level = g?.level || '';
  v.replaceChildren(...(g ? [el('b', { textContent: WORDS[g.level] }), g.any === g.total ? `${g.total} 種狀況都讀得到` : g.level === 'edge' ? `${g.total} 種狀況讀到 ${g.any} 種，挑環境` : `只讀到 ${g.any} 種，手機多半掃不到`] : []));
}

const film = results => {
  const box = $('film');
  while (box.children.length < results.length) box.append(el('li', {}, el('canvas', { width: 180, height: 180 }), el('span')));
  results.forEach((r, i) => {
    const li = box.children[i], c = li.firstChild, g = c.getContext('2d'), raw = el('canvas', { width: r.size, height: r.size }), both = r.zxing && r.strict, any = r.zxing || r.strict;
    raw.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(r.image), r.size, r.size), 0, 0);
    g.imageSmoothingEnabled = r.size > 180;
    g.drawImage(raw, 0, 0, 180, 180);
    li.className = both ? 'yes' : any ? 'half' : 'no';
    li.title = both ? '兩套掃描程式都讀到了' : any ? '一套讀到、一套沒讀到' : '兩套都讀不到';
    li.lastChild.replaceChildren(icon(any ? 'i-check' : 'i-close'), r.name);
  });
};

// 把膽量從 0 到 100 各考一次，成績畫成拉桿的顏色
const TINT = { steady: 'var(--good)', edge: 'var(--warn)', fail: 'var(--bad)' };
const examAt = t => examine(compose(recipe(undefined, { push: t, fine: 400 })));
async function sweep(mine) {
  const key = lookKey();
  if (curve.key !== key) curve = { key, marks: [] };
  const show = () => $('push').style.setProperty('--heat', `linear-gradient(90deg, ${STOPS.map((t, i) => { const c = TINT[curve.marks[i]] || 'var(--line)'; return `${c} ${i ? (t - 0.035) * 100 : 0}%, ${c} ${i < 10 ? (t + 0.035) * 100 : 100}%`; }).join(', ')})`);
  for (const i of [0, 5, 10, 3, 7, 1, 2, 4, 6, 8, 9]) {
    if (curve.marks[i]) continue;
    const g = await examAt(STOPS[i]);
    if (mine !== round) return false;
    curve.marks[i] = g.level;
    show();
    await wait(0);
  }
  show();
  return true;
}

// 自動推：找到最右邊還合格的那一點，再往前試探，最後把拉桿滑過去
async function pushTo(goal) {
  const button = $(goal === 'edge' ? 'toEdge' : 'toSafe'), ok = level => level === 'steady' || (goal === 'edge' && level === 'edge');
  if (!work || button.disabled) return;
  $('toEdge').disabled = $('toSafe').disabled = true;
  cancel();
  const mine = round;
  try {
    if (!await sweep(mine)) return;
    let i = 10;
    while (i >= 0 && !ok(curve.marks[i])) i--;
    if (i < 0) {
      toast(goal === 'edge' ? '這個組合怎麼調都讀不到。把圖縮小、內容縮短，或換一個造型' : '這個組合沒有完全安全的位置，試試「推到極限」，或把圖縮小一點');
      return later();
    }
    // 只停在真的考過、而且及格的那一格（極限附近忽過忽不過，不能用猜的）
    let lo = i * 10, hi = Math.min(100, lo + 10);
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1, g = await examAt(mid / 100);
      if (mine !== round) return;
      if (ok(g.level)) lo = mid; else hi = mid;
    }
    await glide(lo / 100, mine);
  } catch (e) { console.error(e); } finally { $('toEdge').disabled = $('toSafe').disabled = false; }
}
async function glide(to, mine) {
  const from = state.push, calm = matchMedia('(prefers-reduced-motion: reduce)').matches, span = calm ? 1 : 350 + Math.abs(to - from) * 900, t0 = performance.now();
  for (;;) {
    const k = clamp((performance.now() - t0) / span), e = k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2;
    if (mine !== round) return;
    state.push = k < 1 ? lerp(from, to, e) : to;
    $('push').value = state.push * 100;
    work = compose(recipe(undefined, { fine: k < 1 ? 320 : 640 }));
    stage.innerHTML = toSVG(work, { transparent: state.clear });
    skin();
    if (k >= 1) break;
    await new Promise(requestAnimationFrame);
  }
  commit();
  draw();
}

// ── 造型牆：每一格都用使用者自己的網址和圖現畫 ───────────────
const tiles = new Map();
function wallList() { return photo ? [PHOTO, ...STYLES] : STYLES; }
function buildWall() {
  const box = $('wall'), list = wallList();
  for (const st of list) if (!tiles.has(st.id)) {
    const img = el('img', { alt: '' }), b = el('button', { type: 'button', className: 'tile' }, el('span', { className: 'shot' }, img), el('b', { textContent: st.name }));
    b.setAttribute('role', 'radio');
    b.onclick = () => { if (state.style !== st.id) { state.style = st.id; commit(); marks(); draw(true); } };
    tiles.set(st.id, { b, img, key: '' });
  }
  box.replaceChildren(...list.map(st => tiles.get(st.id).b));
}
async function wall(mine) {
  const top = $('wall').getBoundingClientRect(), near = id => { const r = tiles.get(id).b.getBoundingClientRect(); return r.bottom > top.top && r.top < top.bottom && r.left < innerWidth ? 0 : 1; };
  const order = wallList().map(s => [s, near(s.id)]).sort((a, b) => a[1] - b[1]);
  for (const [st] of order) {
    const tile = tiles.get(st.id), key = [state.text, state.palette, state.palette === 'custom' ? state.custom.join() : '', state.frame, artKey()].join('|');
    if (tile.key === key) continue;
    let svg;
    try { svg = toSVG(compose(recipe(st, { push: 0.35, seed: 1, fine: 200 }))); } catch { continue; }
    const url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })), old = tile.img.src;
    tile.img.src = url;
    tile.key = key;
    await tile.img.decode().catch(() => {});
    tile.img.classList.add('in');
    if (old) URL.revokeObjectURL(old);
    if (mine !== round) return;
    await wait(0);
  }
}

// ── 右側面板 ─────────────────────────────────────────────────
// 小圓點：底色留多一點，一眼看出是哪兩個顏色
const eye = p => { const k = inks(p, 0.3), d = k.dark(0); return `<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="19.4" fill="${k.light}" stroke="${d}" stroke-opacity=".22" stroke-width="1.2"/><circle cx="20" cy="20" r="11" fill="none" stroke="${d}" stroke-width="4.4"/><circle cx="20" cy="20" r="5" fill="${d}"/></svg>`; };
const radio = (parent, value, pick, inner) => { const b = el('button', { type: 'button', onclick: () => pick(value) }, ...inner); b.dataset.v = value; b.setAttribute('role', 'radio'); parent.append(b); return b; };
function buildPanels() {
  const setPal = v => { if (state.palette !== v || v === 'custom') { state.palette = v; commit(); marks(); draw(true); } };
  const pals = $('pals');
  radio(pals, '', setPal, ['原味']).className = 'pal word';
  for (const p of PALETTES) { const b = radio(pals, p.id, setPal, []); b.className = 'pal'; b.title = p.name; b.setAttribute('aria-label', p.name); b.innerHTML = eye(p); }
  radio(pals, 'custom', setPal, ['自選']).className = 'pal word';
  ['深色', '底色'].forEach((name, i) => {
    const input = el('input', { type: 'color', value: state.custom[i] });
    input.oninput = () => { state.custom = state.custom.map((q, k) => (k === i ? input.value : q)); draw(); };
    input.onchange = commit;
    $('wells').append(el('label', {}, input, name));
  });
  const setFrame = v => { if (state.frame !== v) { state.frame = v; commit(); marks(); draw(true); } };
  for (const [v, name] of [['', '原味'], ...Object.entries(FRAMES).map(([k, f]) => [k, f.name])]) radio($('frames'), v, setFrame, [icon(`f-${v || 'own'}`), name]);
  for (const v of [512, 1024, 2048, 4096, 0]) radio($('sizes'), v, n => { state.px = n; marks(); keep(); if (!n) $('px').focus(); }, [v ? String(v) : '自訂']);
}
function marks() {
  const on = (box, v) => { for (const b of $(box).children) b.setAttribute('aria-checked', String(b.dataset.v === String(v))); };
  on('pals', state.palette); on('frames', state.frame); on('sizes', state.px);
  for (const [id, t] of tiles) t.b.setAttribute('aria-checked', String(id === state.style));
  $('palName').textContent = photo ? '' : paletteFor(styleOf(state.style)).name;
  $('custom').hidden = state.palette !== 'custom';
  [...$('wells').querySelectorAll('input')].forEach((w, i) => { w.value = state.custom[i]; });
  $('customSize').hidden = state.px !== 0;
  $('px').value = state.own;
  $('clear').checked = state.clear;
  $('clearNote').hidden = !state.clear;
  $('push').value = state.push * 100;
  $('undo').disabled = at < 1; $('redo').disabled = at > past.length - 2;
  $('palNote').hidden = !photo;
  $('have').hidden = !picture; $('drop').hidden = !!picture;
  $('logoTools').hidden = !logo; $('photoTools').hidden = !photo;
  $('plateWrap').hidden = !picture?.cut || picture.cut === picture.full;
  $('size').value = state.size * 100; $('zoom').value = state.crop.zoom * 100; $('cut').checked = state.cut;
  for (const b of document.querySelectorAll('[data-use]')) b.setAttribute('aria-checked', String(b.dataset.use === state.use));
  stage.classList.toggle('grab', !!photo);
}

// ── 上一步、下一步 ───────────────────────────────────────────
const HIST = ['style', 'palette', 'frame', 'push', 'seed', 'custom'];
const past = [];
let at = -1;
function commit() {
  const snap = JSON.stringify(Object.fromEntries(HIST.map(k => [k, state[k]])));
  if (past[at] === snap) return;
  past.splice(at + 1);
  past.push(snap);
  if (past.length > 80) past.shift();
  at = past.length - 1;
  $('undo').disabled = at < 1; $('redo').disabled = true;
}
function travel(d) {
  if (!past[at + d]) return;
  at += d;
  Object.assign(state, JSON.parse(past[at]));
  if (state.style === 'photo' && !photo) state.style = 'garden';
  marks();
  draw(true);
}

// ── 圖片 ─────────────────────────────────────────────────────
let serial = 0;
async function take(file) {
  if (!file) return;
  try {
    const pic = await readPicture(file);
    picture = { ...pic, id: ++serial };
  } catch { return toast('這個檔案讀不了，換 PNG、JPG 或 SVG 試試'); }
  // 有透明底或單色底的多半是 logo；整張滿版的多半是照片
  state.use = picture.cut ? 'logo' : 'photo';
  state.cut = true;
  state.crop = { x: 0.5, y: 0.5, zoom: 1 };
  $('mini').src = (picture.cut || picture.full).toDataURL();
  place(true);
}
function place(fresh = false) {
  const was = !!photo;
  logo = picture && state.use === 'logo' ? asLogo(picture, { size: state.size, plate: !state.cut }) : null;
  photo = picture && state.use === 'photo' ? asPhoto(picture, state.crop) : null;
  if (was !== !!photo) {
    // 融進去：自動換成「照片」造型；拿掉照片就回到原本的造型
    buildWall();
    if (photo) state.style = 'photo';
    else if (state.style === 'photo') { state.style = past[at] ? JSON.parse(past[at]).style : 'garden'; if (state.style === 'photo') state.style = 'garden'; }
  }
  marks();
  draw(fresh);
}
function dropPicture() { picture = null; $('file').value = ''; place(true); }

// 融進去的時候，直接在大圖上拖曳、滾輪縮放
let hold = null;
function slide(dx, dy) {
  const { width: w, height: h } = picture.full, side = Math.min(w, h) / state.crop.zoom, box = stage.firstElementChild.getBoundingClientRect();
  const move = (v, d, full) => (full - side > 1 ? clamp(v - d / box.width * side / (full - side)) : v);
  state.crop = { ...state.crop, x: move(state.crop.x, dx, w), y: move(state.crop.y, dy, h) };
  place();
}
stage.addEventListener('pointerdown', e => { if (!photo || !work) return; hold = [e.clientX, e.clientY]; dragging = true; stage.setPointerCapture(e.pointerId); });
stage.addEventListener('pointermove', e => { if (!hold) return; slide(e.clientX - hold[0], e.clientY - hold[1]); hold = [e.clientX, e.clientY]; });
const letGo = () => { if (!hold) return; hold = null; dragging = false; draw(); };
stage.addEventListener('pointerup', letGo);
stage.addEventListener('pointercancel', letGo);
stage.addEventListener('wheel', e => { if (!photo) return; e.preventDefault(); state.crop = { ...state.crop, zoom: clamp(state.crop.zoom * Math.exp(-e.deltaY * 0.0012), 1, 4) }; place(); }, { passive: false });

// ── 存檔 ─────────────────────────────────────────────────────
const fileName = ext => `QR_${styleOf(state.style).name}_${state.text.replace(/^https?:\/\/(www\.)?/, '').replace(/[^\p{L}\p{N}]+/gu, '-').slice(0, 30).replace(/^-+|-+$/g, '') || '未命名'}${state.clear ? '_透明' : ''}${ext}`;
function hand(blob, name) {
  const a = el('a', { href: URL.createObjectURL(blob), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 20000);
}
async function save(kind) {
  if (!work) return toast('先貼一個網址，或打一段字');
  const b = $(kind === 'png' ? 'savePng' : 'saveSvg'), word = b.querySelector('span'), old = word.textContent;
  b.disabled = true; word.textContent = '處理中';
  await wait(30);
  try {
    const px = kind === 'svg' ? 1200 : state.px || clamp(Math.round(state.own) || 1024, 128, 8192);
    const done = compose(recipe(undefined, { fine: Math.min(px, 1600) })), svg = toSVG(done, { size: kind === 'png' ? px : 1024, transparent: state.clear });
    const canvas = await paint(svg, px);
    // 存之前拿成品再掃一次（透明底就墊白的來掃）
    const test = el('canvas', { width: Math.min(px, 1000), height: Math.min(px, 1000) }), g = test.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, test.width, test.height); g.imageSmoothingQuality = 'high'; g.drawImage(canvas, 0, 0, test.width, test.height);
    const ok = await verify(test, state.text);
    if (kind === 'svg') hand(new Blob([svg], { type: 'image/svg+xml' }), fileName('.svg'));
    else {
      const blob = await new Promise(r => canvas.toBlob(r, 'image/png'));
      if (!blob) throw new Error('blob');
      hand(blob, fileName(`_${px}.png`));
    }
    toast(ok ? '存好了。存之前又拿成品掃過一次，讀得到' : '存好了，但成品掃不出來。把膽量往左拉一點再存一次比較保險');
  } catch (e) { console.error(e); toast('存檔失敗，把尺寸改小一點再試'); } finally { b.disabled = false; word.textContent = old; }
}

let hush = 0;
function toast(message) { const t = $('toast'); t.textContent = message; t.classList.add('on'); clearTimeout(hush); hush = setTimeout(() => t.classList.remove('on'), 4200); }

// ── 接線 ─────────────────────────────────────────────────────
const grow = () => { const t = $('text'); t.style.height = 'auto'; t.style.height = `${Math.min(130, t.scrollHeight)}px`; };
$('text').value = state.text;
$('text').oninput = e => { state.text = e.target.value.trim(); grow(); draw(); };
$('push').oninput = e => { state.push = e.target.value / 100; dragging = true; draw(); };
$('push').onchange = () => { dragging = false; commit(); draw(); };
$('toSafe').onclick = () => pushTo('steady');
$('toEdge').onclick = () => pushTo('edge');
const roll = () => { state.seed = 1 + Math.floor(Math.random() * 99998); commit(); draw(true); };
$('dice').onclick = roll;
$('undo').onclick = () => travel(-1);
$('redo').onclick = () => travel(1);
$('size').oninput = e => { state.size = e.target.value / 100; place(); };
$('zoom').oninput = e => { state.crop = { ...state.crop, zoom: e.target.value / 100 }; place(); };
$('cut').onchange = e => { state.cut = e.target.checked; place(); };
$('clear').onchange = e => { state.clear = e.target.checked; marks(); draw(); };
$('px').onchange = e => { state.own = clamp(Math.round(+e.target.value) || 1500, 128, 8192); marks(); keep(); };
$('savePng').onclick = () => save('png');
$('saveSvg').onclick = () => save('svg');
$('file').onchange = e => take(e.target.files[0]);
$('drop').onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('file').click(); } };
$('drop-out').onclick = dropPicture;
for (const b of document.querySelectorAll('[data-use]')) { b.type = 'button'; b.onclick = () => { if (state.use !== b.dataset.use) { state.use = b.dataset.use; place(true); } }; }
let depth = 0;
addEventListener('dragenter', e => { if (e.dataTransfer?.types.includes('Files')) { depth++; $('veil').classList.add('on'); } });
addEventListener('dragleave', () => { if (depth && !--depth) $('veil').classList.remove('on'); });
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => { e.preventDefault(); depth = 0; $('veil').classList.remove('on'); take([...(e.dataTransfer?.files || [])].find(f => f.type.startsWith('image/'))); });
addEventListener('paste', e => { const f = [...(e.clipboardData?.files || [])].find(q => q.type.startsWith('image/')); if (f) { e.preventDefault(); take(f); } });
addEventListener('keydown', e => {
  const typing = e.target.closest?.('textarea, input:not([type="range"]):not([type="checkbox"])');
  if (typing) return;
  const key = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && key === 'z') { e.preventDefault(); travel(e.shiftKey ? 1 : -1); }
  else if ((e.ctrlKey || e.metaKey) && key === 'y') { e.preventDefault(); travel(1); }
  else if (key === ' ' && !e.target.closest?.('button, label, a, input')) { e.preventDefault(); roll(); }
});

buildWall();
buildPanels();
commit();
marks();
grow();
render();
