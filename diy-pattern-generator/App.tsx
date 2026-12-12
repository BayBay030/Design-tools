import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  Upload,
  RefreshCw,
  Download,
  Layers,
  Trash2,
  FolderOpen,
  X,
  ArrowLeft
} from 'lucide-react';
import { GeneratorSettings, PatternElement } from './types';
import { generateElements, drawSeamlessElement } from './utils/patternUtils';

const PRIMARY_PINK = "#edbbc9"; 
const BORDER_COLOR = "#d4bbed"; 
const TEXT_DARK = "#4a3a5a"; 

// 常用底色，省得每次都要在色塊裡面找
const SWATCHES = [
  "#ffffff", "#fdf2f8", "#edbbc9", "#f6c6a8", "#fde68a",
  "#bbf7d0", "#a7d8f0", "#d4bbed", "#4a3a5a", "#000000",
];

type PreviewMode = 'single' | 'tile' | 'a4';

// 三種預覽的畫布尺寸。a4 是直式 A4 的比例（210:297 ≈ 1:1.414）
const PREVIEW_SIZES: Record<PreviewMode, { w: number; h: number }> = {
  single: { w: 512, h: 512 },
  tile: { w: 600, h: 400 },
  a4: { w: 390, h: 551 },
};
const A4_ACROSS = 4;   // A4 預覽：一排擺幾個圖磚
// 預覽畫布用 2 倍解析度再用 CSS 縮回去：接縫算得準，螢幕上也比較利
const PREVIEW_SCALE = 2;

const hexToHsl = (hex: string) => {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return { h: 0, s: 100, l: 50 };
  const v = parseInt(m[1], 16);
  const r = ((v >> 16) & 255) / 255, g = ((v >> 8) & 255) / 255, b = (v & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0, sat = 0;
  if (max !== min) {
    const d = max - min;
    sat = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0));
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  return { h, s: sat * 100, l: l * 100 };
};

const RetroColorPicker: React.FC<{
  color: string;
  isTransparent: boolean;
  onChangeColor: (hex: string) => void;
  onChangeTransparent: (val: boolean) => void;
}> = ({ color, isTransparent, onChangeColor, onChangeTransparent }) => {
  const init = hexToHsl(color);
  const [hue, setHue] = useState(init.h);
  const [saturation, setSaturation] = useState(init.s);
  const [lightness, setLightness] = useState(init.l);
  const [hexText, setHexText] = useState(color);

  // 外面換了顏色（例如點色票）要把色塊游標同步過來，不然游標會停在舊位置
  useEffect(() => {
    const c = hexToHsl(color);
    setHue(c.h); setSaturation(c.s); setLightness(c.l); setHexText(color);
  }, [color]);

  const hslToHex = (h: number, s: number, l: number) => {
    l /= 100;
    const a = s * Math.min(l, 1 - l) / 100;
    const f = (n: number) => {
      const k = (n + h / 30) % 12;
      const c = l - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
      return Math.round(255 * c).toString(16).padStart(2, '0');
    };
    return `#${f(0)}${f(8)}${f(4)}`;
  };

  // 按著拖也能選色（原本只能點一下）
  const pickSL = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const s = Math.max(0, Math.min(100, ((e.clientX - rect.left) / rect.width) * 100));
    const l = Math.max(0, Math.min(100, 100 - ((e.clientY - rect.top) / rect.height) * 100));
    setSaturation(s); setLightness(l);
    onChangeColor(hslToHex(hue, s, l));
  };
  const pickHue = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const h = Math.max(0, Math.min(360, (1 - (e.clientY - rect.top) / rect.height) * 360));
    setHue(h);
    onChangeColor(hslToHex(h, saturation, lightness));
  };
  const commitHex = (text: string) => {
    setHexText(text);
    const m = /^#?([0-9a-fA-F]{6})$/.exec(text.trim());
    if (m) onChangeColor("#" + m[1].toLowerCase());
  };

  return (
    <div className="flex flex-col gap-2 p-2 win95-window">
      <div className={`flex gap-2 h-28 ${isTransparent ? 'opacity-30 grayscale pointer-events-none' : ''}`}>
        <div
          className="relative flex-1 win95-inset overflow-hidden cursor-crosshair"
          style={{
            background: `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, transparent), hsl(${hue}, 100%, 50%)`,
            borderColor: BORDER_COLOR
          }}
          onMouseDown={pickSL}
          onMouseMove={(e) => { if (e.buttons === 1) pickSL(e); }}
        >
          <div
            className="absolute w-4 h-4 border-2 border-white rounded-full transform -translate-x-1/2 -translate-y-1/2 pointer-events-none"
            style={{ left: `${saturation}%`, top: `${100 - lightness}%`, boxShadow: `0 0 0 2px ${BORDER_COLOR}` }}
          />
        </div>

        <div
          className="w-8 win95-inset relative cursor-pointer"
          style={{
            background: 'linear-gradient(to top, #f00 0%, #ff0 17%, #0f0 33%, #0ff 50%, #00f 67%, #f0f 83%, #f00 100%)',
            borderColor: BORDER_COLOR
          }}
          onMouseDown={pickHue}
          onMouseMove={(e) => { if (e.buttons === 1) pickHue(e); }}
        >
          <div
            className="absolute w-full h-1.5 bg-white border-2 left-0 transform -translate-y-1/2 pointer-events-none"
            style={{ top: `${100 - (hue / 360) * 100}%`, borderColor: BORDER_COLOR }}
          />
        </div>
      </div>

      {/* 常用色票：點一下就換 */}
      <div className={`flex flex-wrap gap-1 ${isTransparent ? 'opacity-30 pointer-events-none' : ''}`}>
        {SWATCHES.map((sw) => (
          <button
            key={sw}
            type="button"
            onClick={() => onChangeColor(sw)}
            title={sw}
            className="w-6 h-6 border-2 hover:scale-110 transition-transform"
            style={{ backgroundColor: sw, borderColor: color.toLowerCase() === sw ? TEXT_DARK : BORDER_COLOR }}
          />
        ))}
      </div>

      <div className="win95-inset p-2 flex items-center gap-2" style={{ borderColor: BORDER_COLOR }}>
        <div
          className="w-9 h-9 border-2 shadow-inner shrink-0"
          style={{
            backgroundColor: isTransparent ? 'transparent' : color,
            borderColor: BORDER_COLOR,
            backgroundImage: isTransparent ? 'url("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAAXNSR0IArs4c6QAAACFJREFUGFdjZEACDAwM/8GAAEjAABMEY4BIICsgS8AAUgMA4v8XAQ46Yg8AAAAASUVORK5CYII=")' : 'none'
          }}
        />
        <div className="flex-1">
          <label className="text-[9px] font-bold text-[#6b21a8] block mb-1 pixel-text">色碼（可以直接貼）</label>
          <input
            type="text"
            value={isTransparent ? '透明' : hexText.toUpperCase()}
            disabled={isTransparent}
            onChange={(e) => commitHex(e.target.value)}
            onBlur={() => setHexText(color)}
            className="w-full bg-[#fdf2f8] border-2 px-2 py-1 text-xs font-mono outline-none text-[#581c87] disabled:opacity-60"
            style={{ borderColor: BORDER_COLOR }}
          />
        </div>
      </div>

      <label className="flex items-center gap-2 px-1 cursor-pointer">
        <input
          type="checkbox"
          checked={isTransparent}
          onChange={(e) => onChangeTransparent(e.target.checked)}
          className="w-4 h-4 cursor-pointer"
          style={{ accentColor: PRIMARY_PINK }}
        />
        <span className="text-[10px] font-bold text-[#6b21a8] pixel-text">背景透明（存出去是去背 PNG）</span>
      </label>
    </div>
  );
};

const App: React.FC = () => {
  const [images, setImages] = useState<HTMLImageElement[]>([]);
  const [elements, setElements] = useState<PatternElement[]>([]);
  const [settings, setSettings] = useState<GeneratorSettings>({
    tileSize: 512,
    density: 1.5,
    minScale: 0.15,
    maxScale: 1.0,
    rotationRange: 180, 
    seed: Math.random(),
    backgroundColor: '#ffffff',
    isTransparent: false
  });
  const [previewMode, setPreviewMode] = useState<PreviewMode>('tile');

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewRef = useRef<HTMLCanvasElement>(null);

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files) return;
    const newImagePromises = Array.from(files).map((file: File) => {
      return new Promise<HTMLImageElement>((resolve) => {
        const reader = new FileReader();
        reader.onload = (event) => {
          const img = new Image();
          img.onload = () => resolve(img);
          img.src = event.target?.result as string;
        };
        reader.readAsDataURL(file);
      });
    });
    Promise.all(newImagePromises).then((loadedImages) => {
      setImages(prev => [...prev, ...loadedImages].slice(0, 8));
    });
    e.target.value = "";   // 同一張圖再選一次也要有反應
  };

  const removeImage = (i: number) => setImages(prev => prev.filter((_, k) => k !== i));

  const handleGenerate = useCallback(() => {
    if (images.length === 0) return;
    const newElements = generateElements(images, settings);
    setElements(newElements);
  }, [images, settings.density, settings.minScale, settings.maxScale, settings.rotationRange, settings.seed]);

  const saveCanvas = (canvas: HTMLCanvasElement, name: string) => {
    const link = document.createElement('a');
    link.download = name;
    link.href = canvas.toDataURL('image/png');
    link.click();
  };

  // 單張：一塊圖磚，自己會無縫接
  const handleDownload = () => {
    if (canvasRef.current) saveCanvas(canvasRef.current, `pattern_${Date.now()}.png`);
  };

  // 組合版：照「鋪開看」的排法輸出 3 橫 x 2 直，直接當底圖用
  const handleDownloadTiled = () => {
    const src = canvasRef.current;
    if (!src) return;
    const size = settings.tileSize;
    const out = document.createElement('canvas');
    out.width = size * 3;
    out.height = size * 2;
    const ctx = out.getContext('2d');
    if (!ctx) return;
    for (let x = 0; x < 3; x++) {
      for (let y = 0; y < 2; y++) {
        ctx.drawImage(src, x * size, y * size);
      }
    }
    saveCanvas(out, `pattern_3x2_${Date.now()}.png`);
  };

  // A4 整張：跟「A4 直式」預覽同一個排法，用圖磚原尺寸輸出，可以直接印
  // 寬 = 圖磚 x 4 = 2048，高照 A4 比例 297/210，所以圖磚不會被縮放、也不會有接縫
  const handleDownloadA4 = () => {
    const src = canvasRef.current;
    if (!src) return;
    const size = settings.tileSize;
    const w = size * A4_ACROSS;
    const h = Math.round((w * 297) / 210);
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    const ctx = out.getContext('2d');
    if (!ctx) return;
    for (let x = 0; x < A4_ACROSS; x++) {
      for (let y = 0; y * size < h; y++) {
        ctx.drawImage(src, x * size, y * size);
      }
    }
    saveCanvas(out, `pattern_A4_${w}x${h}_${Date.now()}.png`);
  };

  // 把母畫布畫到「看得到的那張」。兩種模式都走這裡，
  // 原本單張模式是在 ref callback 裡畫，會慢一步 —— 畫面跟實際下載的圖對不上。
  const drawDisplay = useCallback(() => {
    const source = canvasRef.current;
    const target = previewRef.current;
    if (!source || !target) return;
    const ctx = target.getContext('2d');
    if (!ctx) return;
    const size = settings.tileSize;
    ctx.clearRect(0, 0, target.width, target.height);

    // 每塊圖磚的邊界一律落在整數像素上。
    // 不這樣做的話（例如 A4 寬 390 / 4 = 97.5）圖磚會畫在半個像素上，
    // 瀏覽器反鋸齒就會在接縫處留一條白線。
    const paveTiles = (cols: number, rows: number) => {
      const ex = (i: number) => Math.round((i * target.width) / cols);
      const ey = (i: number) => Math.round((i * target.height) / rows);
      for (let x = 0; x < cols; x++) {
        for (let y = 0; y < rows; y++) {
          const x0 = ex(x), y0 = ey(y);
          ctx.drawImage(source, 0, 0, size, size, x0, y0, ex(x + 1) - x0, ey(y + 1) - y0);
        }
      }
    };

    if (previewMode === 'tile') {
      paveTiles(3, 2);
    } else if (previewMode === 'a4') {
      // 圖磚要維持正方形不能被拉變形：一排固定 A4_ACROSS 個，直向照同樣大小鋪到底
      const t = target.width / A4_ACROSS;
      paveTiles(A4_ACROSS, Math.ceil(target.height / t));
    } else {
      ctx.drawImage(source, 0, 0, size, size, 0, 0, target.width, target.height);
    }
  }, [settings.tileSize, previewMode]);

  useEffect(() => {
    if (images.length > 0) {
      handleGenerate();
    }
  }, [
    images, 
    settings.density, 
    settings.minScale, 
    settings.maxScale, 
    settings.rotationRange, 
    settings.seed,
    handleGenerate
  ]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!settings.isTransparent) {
      ctx.fillStyle = settings.backgroundColor;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    
    elements.forEach(el => drawSeamlessElement(ctx, el, settings.tileSize));

    drawDisplay();
  }, [elements, settings.tileSize, settings.backgroundColor, settings.isTransparent, previewMode, drawDisplay]);

  const pickFiles = () => fileInputRef.current?.click();

  const sectionTitle = "text-[10px] font-bold text-[#8a7fb9] uppercase pixel-text";
  const hintText = "text-[9px] text-[#a99bc4] font-bold";

  return (
    <div className="h-screen w-screen flex flex-col p-4 gap-4 overflow-hidden">
      {/* 上方列：回首頁固定放左上 */}
      <div className="win95-window flex items-center gap-3 px-2 py-1" style={{ borderColor: BORDER_COLOR, borderWidth: '2px' }}>
        <a
          href="../index.html"
          className="win95-button no-underline"
          style={{ borderColor: BORDER_COLOR, color: TEXT_DARK }}
        >
          <ArrowLeft size={14} /> <span className="pixel-text">小工具大幫手</span>
        </a>
        <button onClick={pickFiles} className="win95-button" style={{ borderColor: BORDER_COLOR, color: TEXT_DARK }}>
          <FolderOpen size={14} /> <span className="pixel-text">上傳圖片</span>
        </button>
        <div className="flex-1" />
        <div className="pixel-text text-xl font-bold tracking-widest drop-shadow-md" style={{ color: TEXT_DARK }}>
          PATTERN _MAKER +.exe
        </div>
      </div>

      <div className="flex-1 flex gap-4 overflow-hidden">
        <div className="w-80 flex flex-col gap-4">
          <div className="win95-window flex-1 flex flex-col overflow-hidden" style={{ borderColor: BORDER_COLOR, borderWidth: '2px' }}>
            <div className="win95-title" style={{ borderColor: BORDER_COLOR, color: TEXT_DARK }}>
              <span className="pixel-text">工具箱</span>
            </div>

            <div className="p-3 space-y-5 overflow-y-auto flex-1">
              {/* 1. 圖片 */}
              <section className="space-y-2">
                <h2 className={sectionTitle}>1. 放圖片進來</h2>
                <p className={hintText}>去背 PNG 效果最好，2～5 張最剛好（最多 8 張）</p>
                <input
                  ref={fileInputRef}
                  type="file"
                  multiple
                  accept="image/*"
                  className="hidden"
                  onChange={handleFileUpload}
                />
                <div className="win95-inset p-2 grid grid-cols-4 gap-2 min-h-[64px]" style={{ borderColor: BORDER_COLOR }}>
                  {images.map((img, i) => (
                    <div key={i} className="relative aspect-square border-2 p-1 bg-white shadow-sm" style={{ borderColor: BORDER_COLOR }}>
                      <img src={img.src} className="w-full h-full object-contain" />
                      <button
                        onClick={() => removeImage(i)}
                        title="刪掉這張"
                        className="absolute -top-1.5 -right-1.5 w-4 h-4 bg-white border-2 flex items-center justify-center hover:bg-red-500 hover:text-white"
                        style={{ borderColor: BORDER_COLOR }}
                      >
                        <X size={9} />
                      </button>
                    </div>
                  ))}
                  {images.length < 8 && (
                    <button
                      onClick={pickFiles}
                      title="加圖片"
                      className="aspect-square border-2 border-dashed flex items-center justify-center hover:bg-pink-50"
                      style={{ borderColor: BORDER_COLOR }}
                    >
                      <Upload size={14} style={{ color: PRIMARY_PINK }} />
                    </button>
                  )}
                </div>
                {images.length > 0 && (
                  <button onClick={() => setImages([])} className="win95-button w-full justify-center text-red-600 bg-red-50" style={{ borderColor: BORDER_COLOR }}>
                    <Trash2 size={12} /> <span className="pixel-text">全部清掉</span>
                  </button>
                )}
              </section>

              {/* 2. 底色 */}
              <section className="space-y-2">
                <h2 className={sectionTitle}>2. 底色</h2>
                <RetroColorPicker
                  color={settings.backgroundColor}
                  isTransparent={settings.isTransparent}
                  onChangeColor={(hex) => setSettings({ ...settings, backgroundColor: hex })}
                  onChangeTransparent={(val) => setSettings({ ...settings, isTransparent: val })}
                />
              </section>

              {/* 3. 排列 */}
              <section className="space-y-3">
                <h2 className={sectionTitle}>3. 怎麼排</h2>

                <div className="space-y-1">
                  <div className="flex justify-between text-[10px] font-bold">
                    <span className="pixel-text">密度（擺幾個）</span>
                    <span className="pixel-text" style={{ color: PRIMARY_PINK }}>{settings.density.toFixed(1)}</span>
                  </div>
                  <input
                    type="range" min="0.5" max="8" step="0.1"
                    value={settings.density}
                    onChange={(e) => setSettings({ ...settings, density: parseFloat(e.target.value) })}
                    className="w-full"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex justify-between text-[10px] font-bold">
                    <span className="pixel-text">旋轉亂度</span>
                    <span className="pixel-text" style={{ color: PRIMARY_PINK }}>{Math.round((settings.rotationRange / 360) * 100)}%</span>
                  </div>
                  <input
                    type="range" min="0" max="360" step="1"
                    value={settings.rotationRange}
                    onChange={(e) => setSettings({ ...settings, rotationRange: parseInt(e.target.value) })}
                    className="w-full"
                  />
                  <p className={hintText}>0% = 全部都正的，100% = 每個隨便轉</p>
                </div>

                <div className="space-y-1">
                  <div className="flex justify-between text-[10px] font-bold">
                    <span className="pixel-text">最小尺寸</span>
                    <span className="pixel-text" style={{ color: PRIMARY_PINK }}>{Math.round(settings.minScale * 100)}%</span>
                  </div>
                  <input
                    type="range" min="0.05" max="2" step="0.05"
                    value={settings.minScale}
                    onChange={(e) => {
                      const v = parseFloat(e.target.value);
                      setSettings(s => ({ ...s, minScale: v, maxScale: Math.max(v, s.maxScale) }));
                    }}
                    className="w-full"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex justify-between text-[10px] font-bold">
                    <span className="pixel-text">最大尺寸</span>
                    <span className="pixel-text" style={{ color: PRIMARY_PINK }}>{Math.round(settings.maxScale * 100)}%</span>
                  </div>
                  <input
                    type="range" min="0.05" max="2" step="0.05"
                    value={settings.maxScale}
                    onChange={(e) => {
                      const v = parseFloat(e.target.value);
                      setSettings(s => ({ ...s, maxScale: v, minScale: Math.min(v, s.minScale) }));
                    }}
                    className="w-full"
                  />
                  <p className={hintText}>100% = 原圖大小</p>
                </div>
              </section>

              <button
                onClick={() => setSettings({ ...settings, seed: Math.random() })}
                disabled={images.length === 0}
                className="win95-button w-full justify-center bg-white font-bold py-3 text-sm disabled:opacity-40"
                style={{ borderColor: BORDER_COLOR, color: PRIMARY_PINK }}
              >
                <RefreshCw size={14} /> <span className="pixel-text">重新排一次</span>
              </button>
            </div>
          </div>
        </div>

        <div className="flex-1 flex flex-col gap-4">
          <div className="win95-window flex-1 flex flex-col overflow-hidden" style={{ borderColor: BORDER_COLOR, borderWidth: '2px' }}>
            <div className="win95-title" style={{ borderColor: BORDER_COLOR, color: TEXT_DARK }}>
              <div className="flex items-center gap-2">
                <Layers size={14} />
                <span className="pixel-text">成品預覽</span>
              </div>
              <div className="flex border-2 bg-[#dfdfdf] p-[1px]" style={{ borderColor: BORDER_COLOR }}>
                {([
                  { id: 'single' as PreviewMode, label: '單張', tip: '只看一塊圖磚' },
                  { id: 'tile' as PreviewMode, label: '鋪開看', tip: '排成一片，看接縫有沒有對上' },
                  { id: 'a4' as PreviewMode, label: 'A4 直式', tip: `印在直式 A4 上大概長這樣（一排 ${A4_ACROSS} 個）` },
                ]).map((m) => (
                  <button
                    key={m.id}
                    onClick={() => setPreviewMode(m.id)}
                    title={m.tip}
                    className={`px-3 py-1 text-[10px] font-bold pixel-text ${previewMode === m.id ? 'text-white' : 'hover:bg-white'}`}
                    style={{ backgroundColor: previewMode === m.id ? BORDER_COLOR : 'transparent' }}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 bg-[#d8d1e3] relative overflow-hidden flex items-center justify-center p-6">
              <div className="win95-window p-1 bg-white shadow-2xl overflow-hidden" style={{ borderColor: BORDER_COLOR }}>
                <canvas ref={canvasRef} width={settings.tileSize} height={settings.tileSize} className="hidden" />
                <div
                  className="win95-inset border-none overflow-hidden relative"
                  style={{
                    width: PREVIEW_SIZES[previewMode].w,
                    height: PREVIEW_SIZES[previewMode].h,
                    backgroundImage: settings.isTransparent ? 'url("data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAAXNSR0IArs4c6QAAACFJREFUGFdjZEACDAwM/8GAAEjAABMEY4BIICsgS8AAUgMA4v8XAQ46Yg8AAAAASUVORK5CYII=")' : 'none'
                  }}
                >
                  {/* 兩種模式共用同一張畫布，由 drawDisplay 重畫，看到的就是會下載的 */}
                  <canvas
                    key={previewMode}
                    ref={previewRef}
                    width={PREVIEW_SIZES[previewMode].w * PREVIEW_SCALE}
                    height={PREVIEW_SIZES[previewMode].h * PREVIEW_SCALE}
                    className="w-full h-full block"
                  />
                </div>
              </div>

              {images.length === 0 && (
                <div className="absolute inset-0 flex items-center justify-center bg-[#d8d1e3]/70 backdrop-blur-sm">
                  <div className="win95-window p-8 max-w-sm text-center space-y-3 border-dashed bg-white/90" style={{ borderColor: BORDER_COLOR }}>
                    <p className="pixel-text text-3xl" style={{ color: PRIMARY_PINK }}>還沒有圖片</p>
                    <p className="text-[13px] text-[#4a3a5a] leading-relaxed font-bold pixel-text">
                      左邊「放圖片進來」選 2～5 張<br />就會自動開始排
                    </p>
                    <button onClick={pickFiles} className="win95-button mx-auto" style={{ borderColor: BORDER_COLOR, color: TEXT_DARK }}>
                      <Upload size={14} /> <span className="pixel-text">選圖片</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="bg-[#f5f0f9] border-t-2 p-3 flex justify-between items-center px-4" style={{ borderColor: BORDER_COLOR }}>
              <div className="flex gap-2 flex-wrap text-[9px] font-mono font-bold pixel-text" style={{ color: PRIMARY_PINK }}>
                <span className="bg-white px-2 border-2" style={{ borderColor: BORDER_COLOR }}>單張 {settings.tileSize}×{settings.tileSize}</span>
                <span className="bg-white px-2 border-2" style={{ borderColor: BORDER_COLOR }}>組合版 {settings.tileSize * 3}×{settings.tileSize * 2}</span>
                <span className="bg-white px-2 border-2" style={{ borderColor: BORDER_COLOR }}>A4 {settings.tileSize * A4_ACROSS}×{Math.round((settings.tileSize * A4_ACROSS * 297) / 210)}</span>
                <span className="bg-white px-2 border-2" style={{ borderColor: BORDER_COLOR }}>圖片 {images.length} 張</span>
              </div>
              <div className="flex gap-2 flex-wrap justify-end">
                <button
                  onClick={handleDownload}
                  disabled={images.length === 0}
                  title="一塊圖磚，自己會無縫接（排版軟體拿去當 pattern 用）"
                  className="win95-button bg-white font-bold px-6 py-3 border-4 disabled:opacity-40"
                  style={{ color: TEXT_DARK, borderColor: BORDER_COLOR }}
                >
                  <Download size={20} /> <span className="pixel-text text-base">下載單張</span>
                </button>
                <button
                  onClick={handleDownloadTiled}
                  disabled={images.length === 0}
                  title="照「鋪開看」的排法輸出 3 橫 x 2 直，直接就是一大片"
                  className="win95-button bg-white font-bold px-6 py-3 border-4 disabled:opacity-40"
                  style={{ color: TEXT_DARK, borderColor: BORDER_COLOR }}
                >
                  <Download size={20} /> <span className="pixel-text text-base">下載組合版 3×2</span>
                </button>
                <button
                  onClick={handleDownloadA4}
                  disabled={images.length === 0}
                  title="照 A4 直式預覽的排法輸出整張，解析度約 250dpi，可以直接印"
                  className="win95-button bg-white font-bold px-6 py-3 border-4 disabled:opacity-40"
                  style={{ color: TEXT_DARK, borderColor: BORDER_COLOR }}
                >
                  <Download size={20} /> <span className="pixel-text text-base">下載 A4 整張</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className="win95-window h-14 flex items-center px-1 bg-[#f5f0f9]" style={{ borderColor: BORDER_COLOR, borderWidth: '2px' }}>
        <button
          onClick={pickFiles}
          className="win95-button font-bold px-5 h-11 gap-2 border-2 text-white"
          style={{ background: `linear-gradient(135deg, ${PRIMARY_PINK}, #d8b4fe)`, borderColor: 'white' }}
        >
          <Upload size={14} /> <span className="pixel-text text-md tracking-widest">START</span>
        </button>
        <div className="w-[3px] h-9 mx-3 shadow-[1px_0_0_white]" style={{ backgroundColor: BORDER_COLOR }} />
        <a
          href="https://baybay030.github.io"
          target="_blank"
          rel="noopener noreferrer"
          className="win95-button h-11 px-8 bg-white pixel-text no-underline"
          style={{ color: TEXT_DARK, borderColor: BORDER_COLOR }}
        >⊹ 𝘽🜁𝙔𝘽🜁𝙔</a>
        <div className="flex-1" />
        <div className="win95-inset px-6 py-1 flex items-center gap-3 text-[12px] font-bold h-11 bg-white pixel-text" style={{ color: PRIMARY_PINK, borderColor: BORDER_COLOR }}>
          <div className="w-3 h-3 rounded-full animate-pulse" style={{ backgroundColor: PRIMARY_PINK }} />
          <span>{new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
        </div>
      </div>
    </div>
  );
};

export default App;