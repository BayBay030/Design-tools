/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useCallback, useRef, useEffect } from "react";
import { 
  Upload, 
  RefreshCw, 
  X, 
  Monitor,
  Save,
  Maximize2,
  Layout,
  Zap,
  Dice5,
  Palette,
  Cpu,
  FileDown,
  Layers,
  Eye,
  Home,
  Plus,
  Sparkles,
  Mouse
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { convertTo32BitBMP } from "./lib/bmp";

type ColorDepth = "1bit" | "2bit" | "4bit" | "full";
type DitherType = "ordered" | "floyd" | "none";
type GlitchType = "none" | "tear" | "rgb_split" | "byte_corrupt" | "scanline_drop" | "wave" | "pixel_sort" | "block_shift" | "chaos";
type PaletteType = "default" | "matrix_green" | "amber_bios" | "cga_cyber" | "gameboy" | "plasma_vhs" | "custom";
type ExportSizeMode = "original" | "native_low" | "2x" | "4x";
type ExportFormat = "png" | "jpeg" | "bmp";
type ZoomMode = "fit" | "100" | "200" | "400" | "800";
type ViewLayout = "split" | "output_full";
type GlitchStage = "pre" | "post";

interface GlitchLayer {
  id: number;
  type: GlitchType;
  intensity: number;
  seed: number;
  stage: GlitchStage;
  on: boolean;
}

const GLITCH_OPTIONS: { value: GlitchType; label: string }[] = [
  { value: "tear", label: "水平撕裂 Tear" },
  { value: "rgb_split", label: "色散分離 RGB Split" },
  { value: "byte_corrupt", label: "0&1 破圖 Byte Invert" },
  { value: "scanline_drop", label: "掃描線丟失 Sync Loss" },
  { value: "wave", label: "波浪抖動 Wave" },
  { value: "pixel_sort", label: "像素排序 Pixel Sort" },
  { value: "block_shift", label: "區塊錯位 Block Shift" },
  { value: "chaos", label: "複合崩潰 Full Chaos" },
  { value: "none", label: "（這層不做事）" },
];

// 按「新增圖層」時依序換一種，不會一直給同一個
const NEW_LAYER_CYCLE: GlitchType[] = ["rgb_split", "wave", "scanline_drop", "block_shift", "pixel_sort", "tear"];
const MAX_LAYERS = 6;

const randomSeed = () => Math.floor(Math.random() * 100000);

// 自選色票：把 #rrggbb 轉成數字，並照明暗排好（暗的對應陰影、亮的對應高光）
const parsePalette = (hexes: string[]) =>
  hexes
    .map((h) => {
      const v = parseInt(h.replace("#", ""), 16);
      return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
    })
    .sort((a, b) =>
      (0.299 * a[0] + 0.587 * a[1] + 0.114 * a[2]) - (0.299 * b[0] + 0.587 * b[1] + 0.114 * b[2])
    );

const DEFAULT_CUSTOM_COLORS = ["#10131c", "#3b2a56", "#e24a7a", "#f7e7a3"];

// 讓數值對齊滑桿的刻度，拉桿位置才不會卡在半格
const snap = (v: number, step: number) => Math.round(v / step) * step;
// 小幅亂數：大方向不變，只是每次按略有不同
const jitter = (base: number, spread = 10) =>
  Math.max(5, Math.min(100, snap(base + (Math.random() * 2 - 1) * spread, 5)));
const pickOne = (arr: any[]) => arr[Math.floor(Math.random() * arr.length)];

interface PresetConfig {
  layers: Omit<GlitchLayer, "id">[];
  colorDepth?: ColorDepth;
  ditherType?: DitherType;
  paletteMode?: PaletteType;
  pixelScale?: number;
  contrast?: number;
  bitmapThreshold?: number;
}

// 效果組合包：按一下套用，再按一次重骰 —— 數值小幅變動，大方向保留
const PRESETS: { name: string; hint: string; build: () => PresetConfig }[] = [
  {
    name: "訊號壞掉",
    hint: "水平撕裂 + 顏色錯位，像電視收訊不良",
    build: () => ({
      layers: [
        { type: "tear", intensity: jitter(50), seed: randomSeed(), stage: "pre", on: true },
        { type: "rgb_split", intensity: jitter(35), seed: randomSeed(), stage: "post", on: true },
      ],
      colorDepth: "4bit",
      ditherType: "ordered",
      paletteMode: "default",
      pixelScale: snap(0.25 + Math.random() * 0.1, 0.05),
      contrast: snap(1.4 + Math.random() * 0.4, 0.1),
    }),
  },
  {
    name: "單色老電腦",
    hint: "1-bit 點陣 + 單色螢幕，帶一點點破圖",
    build: () => ({
      layers: [
        { type: "byte_corrupt", intensity: jitter(20, 8), seed: randomSeed(), stage: "post", on: true },
      ],
      colorDepth: "1bit",
      ditherType: "ordered",
      paletteMode: pickOne(["amber_bios", "matrix_green"]) as PaletteType,
      pixelScale: snap(0.14 + Math.random() * 0.08, 0.05),
      contrast: snap(1.6 + Math.random() * 0.5, 0.1),
    }),
  },
  {
    name: "點陣海報",
    hint: "黑底粗網點、1-bit 高對比的印刷海報感（不加故障特效）",
    build: () => ({
      // 海報那種顆粒是「低解析度 + 規則網點」疊出來的，不是特效，所以這包把故障關掉
      layers: [
        { type: "none", intensity: 20, seed: randomSeed(), stage: "post", on: true },
      ],
      colorDepth: "1bit",
      ditherType: "ordered",
      paletteMode: "default",
      pixelScale: snap(0.15 + Math.random() * 0.07, 0.05),
      contrast: snap(2.0 + Math.random() * 0.6, 0.1),
      // 往右 = 更多黑，亮部才會變成浮在黑底上的白點
      bitmapThreshold: Math.round(148 + Math.random() * 34),
    }),
  },
  {
    name: "記憶體壞軌",
    hint: "整塊破圖 + 掃描線丟失",
    build: () => ({
      layers: [
        { type: "byte_corrupt", intensity: jitter(45), seed: randomSeed(), stage: "pre", on: true },
        { type: "scanline_drop", intensity: jitter(30), seed: randomSeed(), stage: "post", on: true },
      ],
      colorDepth: "2bit",
      ditherType: "ordered",
      paletteMode: "default",
      pixelScale: snap(0.2 + Math.random() * 0.1, 0.05),
    }),
  },
  {
    name: "水波訊號",
    hint: "波浪抖動 + 淡淡色散，VHS 帶子鬆掉的感覺",
    build: () => ({
      layers: [
        { type: "wave", intensity: jitter(60), seed: randomSeed(), stage: "pre", on: true },
        { type: "rgb_split", intensity: jitter(25, 8), seed: randomSeed(), stage: "post", on: true },
      ],
      colorDepth: "4bit",
      ditherType: "floyd",
      paletteMode: "plasma_vhs",
      pixelScale: snap(0.3 + Math.random() * 0.1, 0.05),
    }),
  },
  {
    name: "資料崩壞",
    hint: "區塊錯位 + 像素排序，檔案被壓壞的樣子",
    build: () => ({
      layers: [
        { type: "block_shift", intensity: jitter(40), seed: randomSeed(), stage: "pre", on: true },
        { type: "pixel_sort", intensity: jitter(35), seed: randomSeed(), stage: "post", on: true },
      ],
      colorDepth: "4bit",
      ditherType: "none",
      paletteMode: "default",
      pixelScale: snap(0.28 + Math.random() * 0.12, 0.05),
    }),
  },
  {
    name: "全面崩潰",
    hint: "所有效果一起上，再疊一層撕裂",
    build: () => ({
      layers: [
        { type: "chaos", intensity: jitter(55), seed: randomSeed(), stage: "pre", on: true },
        { type: "tear", intensity: jitter(30), seed: randomSeed(), stage: "post", on: true },
      ],
      colorDepth: "2bit",
      ditherType: "ordered",
      paletteMode: "cga_cyber",
      pixelScale: snap(0.2 + Math.random() * 0.1, 0.05),
    }),
  },
];

// Win95 群組框：一個標題配一塊內容，控制項才不會全部擠成一排
// （定義在元件外面，不然每次重畫都會被當成新元件，拉滑桿會中斷）
const Group = ({ title, icon, children, className = "", bodyClass = "flex items-center gap-x-3 gap-y-1.5 flex-wrap" }: {
  title: string;
  icon?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClass?: string;
}) => (
  <div className={`win-outset bg-win-bg ${className}`}>
    <div className="px-1.5 py-[3px] border-b border-win-border-dark bg-gray-100 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-win-blue">
      {icon}{title}
    </div>
    <div className={`p-1.5 ${bodyClass}`}>{children}</div>
  </div>
);

const Field = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <label className="flex items-center gap-1.5">
    <span className="text-[11px] font-bold text-gray-700 shrink-0">{label}</span>
    {children}
  </label>
);

// 故障圖層的一列
const LayerRow = ({ layer, index, canRemove, onChange, onRemove, onReroll }: {
  layer: GlitchLayer;
  index: number;
  canRemove: boolean;
  onChange: (patch: Partial<GlitchLayer>) => void;
  onRemove: () => void;
  onReroll: () => void;
}) => {
  const off = !layer.on || layer.type === "none";
  return (
    <div className={`flex items-center gap-1.5 flex-wrap px-1.5 py-1 win-inset ${off ? "bg-gray-200" : "bg-white"}`}>
      <input
        type="checkbox"
        checked={layer.on}
        onChange={(e) => onChange({ on: e.target.checked })}
        title="這層要不要算進去"
        className="w-3.5 h-3.5 shrink-0"
      />
      <span className="text-[11px] font-bold font-mono text-win-blue w-11 shrink-0">第{index + 1}層</span>

      <select
        value={layer.type}
        onChange={(e) => onChange({ type: e.target.value as GlitchType })}
        disabled={!layer.on}
        className="text-[12px] bg-white win-inset px-1 py-0.5 outline-none font-bold flex-1 min-w-[150px] disabled:opacity-50"
      >
        {GLITCH_OPTIONS.map((o) => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>

      <select
        value={layer.stage}
        onChange={(e) => onChange({ stage: e.target.value as GlitchStage })}
        disabled={off}
        title="點陣化前＝故障會跟著一起被網點化，融進像素裡；點陣化後＝故障蓋在點陣圖上面，邊緣是銳利的"
        className="text-[12px] bg-white win-inset px-1 py-0.5 outline-none font-bold disabled:opacity-50"
      >
        <option value="pre">點陣化前</option>
        <option value="post">點陣化後</option>
      </select>

      <span className="flex items-center gap-1">
        <span className="text-[11px] font-bold text-gray-700">強度</span>
        <input
          type="range"
          min="1"
          max="100"
          step="1"
          value={layer.intensity}
          disabled={off}
          onChange={(e) => onChange({ intensity: Number(e.target.value) })}
          className="w-16 sm:w-20 h-3 disabled:opacity-40"
        />
        <span className="text-[11px] w-8 text-right font-mono font-bold text-gray-800">{layer.intensity}%</span>
      </span>

      <button
        onClick={onReroll}
        disabled={off}
        title="這層換一組隨機圖樣"
        className="px-1.5 py-0.5 win-outset flex items-center gap-1 text-[11px] bg-win-bg active:win-inset font-bold hover:bg-gray-100 disabled:opacity-40"
      >
        <Dice5 size={13} className="text-red-700" /> #{layer.seed % 1000}
      </button>

      <button
        onClick={onRemove}
        disabled={!canRemove}
        title={canRemove ? "刪掉這一層" : "至少要留一層"}
        className="w-6 h-6 win-outset bg-win-bg flex items-center justify-center hover:bg-red-500 hover:text-white active:win-inset disabled:opacity-30 shrink-0"
      >
        <X size={12} />
      </button>
    </div>
  );
};

export default function App() {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [processedUrl, setProcessedUrl] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  
  // Dimensions
  const [sourceDimensions, setSourceDimensions] = useState<{ width: number; height: number } | null>(null);
  const [renderDimensions, setRenderDimensions] = useState<{ width: number; height: number } | null>(null);
  const [lowResDimensions, setLowResDimensions] = useState<{ width: number; height: number } | null>(null);
  
  const fileInputRef = useRef<HTMLInputElement>(null);
  const outputViewportRef = useRef<HTMLDivElement>(null);

  // Retro Bitmap Engine Controls
  const [colorDepth, setColorDepth] = useState<ColorDepth>("1bit");
  const [ditherType, setDitherType] = useState<DitherType>("ordered");
  // Bitmap threshold: the black/white cut-off. 128 reproduces the old fixed behaviour.
  const [bitmapThreshold, setBitmapThreshold] = useState<number>(128);
  const [contrast, setContrast] = useState(1.6);
  const [pixelScale, setPixelScale] = useState(0.25); // Scale factor (0.05 to 1.0)
  
  // ========================================================
  // 故障特效圖層（可自由增減，由上往下依序疊）
  // 預設這兩層 = 以前寫死的 Pass 1 / Pass 2
  // ========================================================
  const [layers, setLayers] = useState<GlitchLayer[]>([
    { id: 1, type: "tear", intensity: 45, seed: 42, stage: "pre", on: true },
    { id: 2, type: "byte_corrupt", intensity: 35, seed: 88, stage: "post", on: true },
  ]);
  const nextLayerId = useRef(3);

  const [paletteMode, setPaletteMode] = useState<PaletteType>("default");
  const [customColors, setCustomColors] = useState<string[]>(DEFAULT_CUSTOM_COLORS);
  const [activePreset, setActivePreset] = useState<string | null>(null);
  
  // Export & Viewport Inspection Controls
  const [exportFormat, setExportFormat] = useState<ExportFormat>("png");
  const [exportSizeMode, setExportSizeMode] = useState<ExportSizeMode>("original");
  const [showScanlinesOverlay, setShowScanlinesOverlay] = useState(false);
  
  // 1:1 Actual Scale & Pan/Zoom Controls
  const [zoomMode, setZoomMode] = useState<ZoomMode>("100"); // Default 100% (1:1 actual pixels)
  const [panOffset, setPanOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [viewLayout, setViewLayout] = useState<ViewLayout>("split");
  const [isHoldingOriginal, setIsHoldingOriginal] = useState(false);

  const reset = () => {
    if (preview) URL.revokeObjectURL(preview);
    if (processedUrl) URL.revokeObjectURL(processedUrl);
    setFile(null);
    setPreview(null);
    setProcessedUrl(null);
    setError(null);
    setSourceDimensions(null);
    setRenderDimensions(null);
    setLowResDimensions(null);
    setPanOffset({ x: 0, y: 0 });
  };

  const processSelectedFile = (selected: File) => {
    if (!selected.type.startsWith('image/')) {
      setError('Invalid File Type. Please upload an image file (PNG, JPG, WEBP).');
      return;
    }
    setError(null);
    setFile(selected);
    const url = URL.createObjectURL(selected);
    setPreview(url);
    setProcessedUrl(null);
    setPanOffset({ x: 0, y: 0 });
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const selected = e.target.files?.[0];
    if (selected) {
      processSelectedFile(selected);
    }
  };

  // Pseudo-random generator using seed for reproducible glitch patterns
  const createSeededRandom = (seed: number) => {
    let s = seed;
    return () => {
      s = (s * 9301 + 49297) % 233280;
      return s / 233280;
    };
  };

  // Execute a single isolated Glitch Pass on target pixel buffer
  const executeGlitchPass = (
    data: Uint8ClampedArray,
    targetW: number,
    targetH: number,
    type: GlitchType,
    intensityVal: number,
    seed: number
  ) => {
    if (type === "none" || intensityVal <= 0) return;
    const intensity = intensityVal / 100;
    const random = createSeededRandom(seed);
    // 複合崩潰會一次跑所有效果，每個都收斂一點才不會整張糊掉
    const chaosScale = type === "chaos" ? 0.6 : 1;

    // 1. Horizontal VRAM Tear / Slice displacement
    if (type === "tear" || type === "chaos") {
      const numSlices = Math.floor(1 + intensity * 8 * random() + intensity * 5);
      for (let s = 0; s < numSlices; s++) {
        const sliceY = Math.floor(random() * targetH);
        const sliceHeight = Math.max(1, Math.floor((1 + random() * 5) * (1 + intensity * 3)));
        const maxShift = Math.floor(targetW * (0.05 + intensity * 0.25));
        const shiftX = Math.floor((random() - 0.5) * 2 * maxShift);

        if (shiftX !== 0) {
          for (let y = sliceY; y < Math.min(targetH, sliceY + sliceHeight); y++) {
            const rowBuffer = new Uint8ClampedArray(targetW * 4);
            const rowOffset = y * targetW * 4;
            for (let i = 0; i < targetW * 4; i++) {
              rowBuffer[i] = data[rowOffset + i];
            }
            for (let x = 0; x < targetW; x++) {
              const srcX = (x - shiftX + targetW) % targetW;
              const destIdx = rowOffset + x * 4;
              const srcIdx = srcX * 4;
              data[destIdx] = rowBuffer[srcIdx];
              data[destIdx + 1] = rowBuffer[srcIdx + 1];
              data[destIdx + 2] = rowBuffer[srcIdx + 2];
              data[destIdx + 3] = rowBuffer[srcIdx + 3];
            }
          }
        }
      }
    }

    // 2. RGB Channel Split / Chromatic Displacement
    if (type === "rgb_split" || type === "chaos") {
      const splitAmount = Math.max(1, Math.floor(1 + intensity * targetW * 0.08));
      const redShift = Math.floor((random() > 0.5 ? 1 : -1) * splitAmount);
      const blueShift = -redShift;

      const snapshot = new Uint8ClampedArray(data);
      for (let y = 0; y < targetH; y++) {
        for (let x = 0; x < targetW; x++) {
          const idx = (y * targetW + x) * 4;
          
          // Shift Red
          const rX = Math.min(Math.max(x + redShift, 0), targetW - 1);
          const rIdx = (y * targetW + rX) * 4;
          data[idx] = snapshot[rIdx];

          // Shift Blue
          const bX = Math.min(Math.max(x + blueShift, 0), targetW - 1);
          const bIdx = (y * targetW + bX) * 4;
          data[idx + 2] = snapshot[bIdx + 2];
        }
      }
    }

    // 3. 破圖：記憶體區塊壞掉。每一塊都是「整塊同一種壞法」的實心色塊，
    //    不做黑白網點也不做棋盤條紋（那兩種會在畫面上長出黑白格子）
    if (type === "byte_corrupt" || type === "chaos") {
      const numBlocks = Math.floor((2 + intensity * 12) * chaosScale);
      for (let b = 0; b < numBlocks; b++) {
        const bx = Math.floor(random() * Math.max(1, targetW - 4));
        const by = Math.floor(random() * Math.max(1, targetH - 4));
        const bw = Math.min(targetW - bx, Math.floor(2 + random() * targetW * (0.1 + intensity * 0.2)));
        const bh = Math.min(targetH - by, Math.floor(1 + random() * targetH * (0.05 + intensity * 0.1)));
        const mode = random();

        // 這塊的代表色：拿中心點的顏色，整塊要填同一色時用它
        const mid = ((by + (bh >> 1)) * targetW + bx + (bw >> 1)) * 4;
        const mr = data[mid], mg = data[mid + 1], mb = data[mid + 2];

        for (let py = by; py < by + bh; py++) {
          for (let px = bx; px < bx + bw; px++) {
            const idx = (py * targetW + px) * 4;
            if (mode < 0.45) {
              // 整塊反相（原本的明暗還看得出來）
              data[idx] = 255 - data[idx];
              data[idx + 1] = 255 - data[idx + 1];
              data[idx + 2] = 255 - data[idx + 2];
            } else if (mode < 0.78) {
              // 整塊卡在同一個顏色（記憶體讀到同一個值）
              data[idx] = mr;
              data[idx + 1] = mg;
              data[idx + 2] = mb;
            } else {
              // 整塊色版錯位 R->G->B->R
              const r = data[idx], g = data[idx + 1], bl = data[idx + 2];
              data[idx] = g;
              data[idx + 1] = bl;
              data[idx + 2] = r;
            }
          }
        }
      }
    }

    // 5. 波浪抖動：整排整排照正弦波左右推，像訊號在抖
    if (type === "wave" || type === "chaos") {
      const amp = Math.max(1, Math.round(targetW * (0.005 + intensity * 0.06) * chaosScale));
      const freq = (0.03 + random() * 0.08) * (1 + intensity * 0.6);
      const freq2 = freq * (1.6 + random());
      const phase = random() * Math.PI * 2;
      const snapshot = new Uint8ClampedArray(data);
      for (let y = 0; y < targetH; y++) {
        const shift = Math.round(
          Math.sin(y * freq + phase) * amp + Math.sin(y * freq2 + phase * 1.7) * amp * 0.35
        );
        if (shift === 0) continue;
        for (let x = 0; x < targetW; x++) {
          const sx = (((x - shift) % targetW) + targetW) % targetW;
          const d = (y * targetW + x) * 4;
          const sIdx = (y * targetW + sx) * 4;
          data[d] = snapshot[sIdx];
          data[d + 1] = snapshot[sIdx + 1];
          data[d + 2] = snapshot[sIdx + 2];
          data[d + 3] = snapshot[sIdx + 3];
        }
      }
    }

    // 6. 像素排序：隨機挑幾段橫線，把那一段照亮度重排，拉出流動的色帶
    if (type === "pixel_sort" || type === "chaos") {
      const rows = Math.floor(targetH * (0.06 + intensity * 0.4) * chaosScale);
      for (let r = 0; r < rows; r++) {
        const y = Math.floor(random() * targetH);
        const segW = Math.max(4, Math.floor(targetW * (0.1 + random() * (0.15 + intensity * 0.6))));
        const x0 = Math.floor(random() * Math.max(1, targetW - segW));
        const seg: number[][] = [];
        for (let x = x0; x < Math.min(targetW, x0 + segW); x++) {
          const i = (y * targetW + x) * 4;
          seg.push([data[i], data[i + 1], data[i + 2], data[i + 3]]);
        }
        const up = random() > 0.5 ? 1 : -1;
        seg.sort(
          (a, b) =>
            up *
            ((0.299 * a[0] + 0.587 * a[1] + 0.114 * a[2]) -
              (0.299 * b[0] + 0.587 * b[1] + 0.114 * b[2]))
        );
        for (let k = 0; k < seg.length; k++) {
          const i = (y * targetW + x0 + k) * 4;
          data[i] = seg[k][0];
          data[i + 1] = seg[k][1];
          data[i + 2] = seg[k][2];
          data[i + 3] = seg[k][3];
        }
      }
    }

    // 7. 區塊錯位：整塊方格被複製到別的位置，像壓壞的 JPEG
    if (type === "block_shift" || type === "chaos") {
      const grid = Math.max(3, Math.floor(Math.min(targetW, targetH) / (6 + random() * 8)));
      const swaps = Math.floor((3 + intensity * 24) * chaosScale);
      const snapshot = new Uint8ClampedArray(data);
      for (let b = 0; b < swaps; b++) {
        const sx = Math.floor(random() * Math.max(1, targetW - grid));
        const sy = Math.floor(random() * Math.max(1, targetH - grid));
        const dx = Math.floor(random() * Math.max(1, targetW - grid));
        const dy = Math.floor(random() * Math.max(1, targetH - grid));
        for (let y = 0; y < grid; y++) {
          for (let x = 0; x < grid; x++) {
            const sIdx = ((sy + y) * targetW + sx + x) * 4;
            const dIdx = ((dy + y) * targetW + dx + x) * 4;
            data[dIdx] = snapshot[sIdx];
            data[dIdx + 1] = snapshot[sIdx + 1];
            data[dIdx + 2] = snapshot[sIdx + 2];
          }
        }
      }
    }

    // 4. Signal Dropout Lines & Dead Scanlines (信號遺失黑/亮線)
    if (type === "scanline_drop" || type === "chaos") {
      const numDeadLines = Math.floor((1 + intensity * 8) * chaosScale);
      for (let l = 0; l < numDeadLines; l++) {
        const lineY = Math.floor(random() * targetH);
        const isWhite = random() > 0.6;
        const lineOffset = lineY * targetW * 4;
        for (let x = 0; x < targetW; x++) {
          const idx = lineOffset + x * 4;
          const val = isWhite ? 255 : 0;
          data[idx] = val;
          data[idx + 1] = val;
          data[idx + 2] = val;
        }
      }
    }
  };

  // Core 90s Bitmap & 2-Pass Glitch Render Engine
  const applyRetroEffect = useCallback(async () => {
    if (!preview) return;
    setIsProcessing(true);
    setError(null);
    
    try {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.src = preview;
      await new Promise((resolve, reject) => {
        img.onload = resolve;
        img.onerror = () => reject(new Error('Failed to load image buffer into memory.'));
      });

      setSourceDimensions({ width: img.width, height: img.height });

      // Target downscale resolution based on pixelScale (0.05 to 1.0)
      const targetW = Math.max(8, Math.floor(img.width * pixelScale));
      const targetH = Math.max(8, Math.floor(img.height * pixelScale));
      setLowResDimensions({ width: targetW, height: targetH });

      // Final output dimension based on exportSizeMode
      let finalOutW = img.width;
      let finalOutH = img.height;
      if (exportSizeMode === "native_low") {
        finalOutW = targetW;
        finalOutH = targetH;
      } else if (exportSizeMode === "2x") {
        finalOutW = targetW * 2;
        finalOutH = targetH * 2;
      } else if (exportSizeMode === "4x") {
        finalOutW = targetW * 4;
        finalOutH = targetH * 4;
      }

      setRenderDimensions({ width: finalOutW, height: finalOutH });

      const canvas = document.createElement('canvas');
      canvas.width = finalOutW;
      canvas.height = finalOutH;

      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('Canvas context initialization failed');

      // 1. Pre-process on intermediate downscaled canvas
      const tempCanvas = document.createElement('canvas');
      tempCanvas.width = targetW;
      tempCanvas.height = targetH;
      const tempCtx = tempCanvas.getContext('2d', { willReadFrequently: true });
      if (!tempCtx) throw new Error('Temp Canvas initialization failed');
      
      // Draw and apply contrast
      tempCtx.filter = `contrast(${contrast})`;
      tempCtx.drawImage(img, 0, 0, targetW, targetH);
      const imageData = tempCtx.getImageData(0, 0, targetW, targetH);
      const data = imageData.data;

      // ========================================================
      // 故障圖層：標成「點陣化前」的，先照順序疊上去
      // ========================================================
      layers.forEach((layer) => {
        if (layer.on && layer.type !== "none" && layer.stage === "pre") {
          executeGlitchPass(data, targetW, targetH, layer.type, layer.intensity, layer.seed);
        }
      });

      // ========================================================
      // STAGE 2: Quantization & Dithering Algorithms
      // ========================================================
      const bayer8x8 = [
        [ 0, 48, 12, 60,  3, 51, 15, 63],
        [32, 16, 44, 28, 35, 19, 47, 31],
        [ 8, 56,  4, 52, 11, 59,  7, 55],
        [40, 24, 36, 20, 43, 27, 39, 23],
        [ 2, 50, 14, 62,  1, 49, 13, 61],
        [34, 18, 46, 30, 33, 17, 45, 29],
        [10, 58,  6, 54,  9, 57,  5, 53],
        [42, 26, 38, 22, 41, 25, 37, 21]
      ].map(row => row.map(v => v / 64));

      const levels = {
        "1bit": 2,
        "2bit": 4,
        "4bit": 16,
        "full": 256
      }[colorDepth];

      // BITMAP THRESHOLD: shift every channel before quantisation so the point where
      // a pixel flips black/white follows the slider. 128 = unchanged.
      if (colorDepth !== "full" && bitmapThreshold !== 128) {
        const shift = 127.5 - bitmapThreshold;
        for (let i = 0; i < data.length; i += 4) {
          data[i]     = data[i]     + shift;
          data[i + 1] = data[i + 1] + shift;
          data[i + 2] = data[i + 2] + shift;
        }
      }

      if (ditherType === "ordered" && colorDepth !== "full") {
        for (let y = 0; y < targetH; y++) {
          for (let x = 0; x < targetW; x++) {
            const i = (y * targetW + x) * 4;
            const threshold = bayer8x8[y % 8][x % 8] - 0.5;
            for (let channel = 0; channel < 3; channel++) {
              const oldVal = data[i + channel];
              const dither = threshold * (255 / (levels - 1));
              data[i + channel] = Math.max(0, Math.min(255, Math.round((oldVal + dither) / (255 / (levels - 1))) * (255 / (levels - 1))));
            }
          }
        }
      } else if (ditherType === "floyd" && colorDepth !== "full") {
        const errData = new Float32Array(data.length);
        for (let i = 0; i < data.length; i++) errData[i] = data[i];

        for (let y = 0; y < targetH; y++) {
          for (let x = 0; x < targetW; x++) {
            const i = (y * targetW + x) * 4;
            for (let channel = 0; channel < 3; channel++) {
              const oldVal = errData[i + channel];
              const newVal = Math.max(0, Math.min(255, Math.round(oldVal / (255 / (levels - 1))) * (255 / (levels - 1))));
              const error = oldVal - newVal;
              
              data[i + channel] = newVal;
              
              // Error diffusion to neighbors
              const distribute = (dx: number, dy: number, factor: number) => {
                const nx = x + dx;
                const ny = y + dy;
                if (nx >= 0 && nx < targetW && ny >= 0 && ny < targetH) {
                  const ni = (ny * targetW + nx) * 4 + channel;
                  errData[ni] += error * factor;
                }
              };
              distribute(1, 0, 7/16);
              distribute(-1, 1, 3/16);
              distribute(0, 1, 5/16);
              distribute(1, 1, 1/16);
            }
          }
        }
      } else if (colorDepth !== "full") {
        for (let i = 0; i < data.length; i += 4) {
          for (let c = 0; c < 3; c++) {
            data[i + c] = Math.max(0, Math.min(255, Math.round(data[i + c] / (255 / (levels - 1))) * (255 / (levels - 1))));
          }
        }
      }

      // ========================================================
      // 故障圖層：標成「點陣化後」的，蓋在點陣圖上面
      // ========================================================
      layers.forEach((layer) => {
        if (layer.on && layer.type !== "none" && layer.stage === "post") {
          executeGlitchPass(data, targetW, targetH, layer.type, layer.intensity, layer.seed);
        }
      });

      // ========================================================
      // STAGE 4: CRT Phosphor / Retro Palette Mapping
      // ========================================================
      if (paletteMode !== "default") {
        // 自選色票先算好，不要在每個像素裡重算
        const customPal = paletteMode === "custom" ? parsePalette(customColors) : [];

        for (let i = 0; i < data.length; i += 4) {
          const lum = (0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]) / 255;

          if (paletteMode === "custom") {
            if (customPal.length) {
              const c = customPal[Math.min(customPal.length - 1, Math.floor(lum * customPal.length))];
              data[i] = c[0];
              data[i + 1] = c[1];
              data[i + 2] = c[2];
            }
          } else if (paletteMode === "matrix_green") {
            data[i] = Math.floor(lum * 20);
            data[i + 1] = Math.floor(lum * 255);
            data[i + 2] = Math.floor(lum * 60);
          } else if (paletteMode === "amber_bios") {
            data[i] = Math.floor(lum * 255);
            data[i + 1] = Math.floor(lum * 170);
            data[i + 2] = Math.floor(lum * 10);
          } else if (paletteMode === "cga_cyber") {
            if (lum < 0.25) {
              data[i] = 0; data[i + 1] = 0; data[i + 2] = 0;
            } else if (lum < 0.55) {
              data[i] = 0; data[i + 1] = 220; data[i + 2] = 220;
            } else if (lum < 0.85) {
              data[i] = 230; data[i + 1] = 0; data[i + 2] = 230;
            } else {
              data[i] = 255; data[i + 1] = 255; data[i + 2] = 255;
            }
          } else if (paletteMode === "gameboy") {
            if (lum < 0.25) {
              data[i] = 15; data[i + 1] = 56; data[i + 2] = 15;
            } else if (lum < 0.5) {
              data[i] = 48; data[i + 1] = 98; data[i + 2] = 48;
            } else if (lum < 0.75) {
              data[i] = 139; data[i + 1] = 172; data[i + 2] = 15;
            } else {
              data[i] = 155; data[i + 1] = 188; data[i + 2] = 15;
            }
          } else if (paletteMode === "plasma_vhs") {
            data[i] = Math.floor(lum * 240);
            data[i + 1] = Math.floor((1 - lum) * 120 + lum * 60);
            data[i + 2] = Math.floor(255 - lum * 80);
          }
        }
      }

      tempCtx.putImageData(imageData, 0, 0);
      
      // Upscale precisely with crisp nearest-neighbor (zero blur)
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(tempCanvas, 0, 0, targetW, targetH, 0, 0, canvas.width, canvas.height);
      
      // BMP is not a canvas.toBlob format, so encode it straight from the pixels.
      let blob: Blob | null;
      if (exportFormat === "bmp") {
        const outPixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
        blob = new Blob([convertTo32BitBMP(outPixels)], { type: "image/bmp" });
      } else {
        const mimeType = exportFormat === "jpeg" ? "image/jpeg" : "image/png";
        blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, mimeType, 0.95));
      }
      if (!blob) throw new Error('Blob generation failed');
      
      const url = URL.createObjectURL(blob);
      setProcessedUrl(url);
    } catch (err: any) {
      console.error(err);
      setError(err?.message || 'System Failure in VRAM processing.');
    } finally {
      setIsProcessing(false);
    }
  }, [
    preview, 
    pixelScale, 
    contrast, 
    colorDepth, 
    ditherType, 
    bitmapThreshold, 
    layers,
    paletteMode,
    customColors,
    exportFormat, 
    exportSizeMode
  ]);

  // Auto trigger render on parameter change
  useEffect(() => {
    if (preview) {
      const timer = setTimeout(() => {
        applyRetroEffect();
      }, 100);
      return () => clearTimeout(timer);
    }
  }, [
    preview, 
    pixelScale, 
    contrast, 
    colorDepth, 
    ditherType, 
    bitmapThreshold, 
    layers,
    paletteMode,
    customColors,
    exportFormat, 
    exportSizeMode, 
    applyRetroEffect
  ]);

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const dropped = e.dataTransfer.files?.[0];
    if (dropped) processSelectedFile(dropped);
  };

  // ---- 故障圖層操作 ----
  const patchLayer = (id: number, patch: Partial<GlitchLayer>) =>
    setLayers((ls) => ls.map((l) => (l.id === id ? { ...l, ...patch } : l)));

  const addLayer = () =>
    setLayers((ls) => {
      if (ls.length >= MAX_LAYERS) return ls;
      const id = nextLayerId.current++;
      return [
        ...ls,
        {
          id,
          type: NEW_LAYER_CYCLE[ls.length % NEW_LAYER_CYCLE.length],
          intensity: 40,
          seed: randomSeed(),
          stage: "post" as GlitchStage,
          on: true,
        },
      ];
    });

  const removeLayer = (id: number) =>
    setLayers((ls) => (ls.length <= 1 ? ls : ls.filter((l) => l.id !== id)));

  const rerollLayer = (id: number) => patchLayer(id, { seed: randomSeed() });

  const randomizeBothSeeds = () =>
    setLayers((ls) => ls.map((l) => ({ ...l, seed: randomSeed() })));

  const activeLayers = layers.filter((l) => l.on && l.type !== "none");

  // ---- 自選色票 ----
  const setColorAt = (i: number, hex: string) =>
    setCustomColors((cs) => cs.map((c, k) => (k === i ? hex : c)));
  const addColor = () =>
    setCustomColors((cs) => (cs.length >= 8 ? cs : [...cs, "#ffffff"]));
  const removeColor = (i: number) =>
    setCustomColors((cs) => (cs.length <= 2 ? cs : cs.filter((_, k) => k !== i)));

  // ---- 效果組合包：套用（每按一次重骰一組數值）----
  const applyPreset = (preset: (typeof PRESETS)[number]) => {
    const cfg = preset.build();
    let id = nextLayerId.current;
    setLayers(cfg.layers.map((l) => ({ ...l, id: id++ })));
    nextLayerId.current = id;
    if (cfg.colorDepth) setColorDepth(cfg.colorDepth);
    if (cfg.ditherType) setDitherType(cfg.ditherType);
    if (cfg.paletteMode) setPaletteMode(cfg.paletteMode);
    if (cfg.pixelScale) setPixelScale(cfg.pixelScale);
    if (cfg.contrast) setContrast(cfg.contrast);
    if (cfg.bitmapThreshold) setBitmapThreshold(cfg.bitmapThreshold);
    setActivePreset(preset.name);
  };

  // Zoom scale helper
  const getDisplayZoom = () => {
    if (zoomMode === "fit") return 1.0;
    if (zoomMode === "100") return 1.0;
    if (zoomMode === "200") return 2.0;
    if (zoomMode === "400") return 4.0;
    if (zoomMode === "800") return 8.0;
    return 1.0;
  };

  // Drag & Pan handlers
  const handleMouseDown = (e: React.MouseEvent) => {
    if (zoomMode === "fit") return;
    setIsDragging(true);
    setDragStart({ x: e.clientX - panOffset.x, y: e.clientY - panOffset.y });
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (isDragging && zoomMode !== "fit") {
      setPanOffset({
        x: e.clientX - dragStart.x,
        y: e.clientY - dragStart.y
      });
    }
  };

  const handleMouseUp = () => {
    setIsDragging(false);
  };

  // Wheel zoom handler on the preview viewport
  const handleWheel = (e: React.WheelEvent) => {
    if (!processedUrl) return;
    e.preventDefault();
    if (e.deltaY < 0) {
      // Zoom in
      if (zoomMode === "fit") setZoomMode("100");
      else if (zoomMode === "100") setZoomMode("200");
      else if (zoomMode === "200") setZoomMode("400");
      else if (zoomMode === "400") setZoomMode("800");
    } else {
      // Zoom out
      if (zoomMode === "800") setZoomMode("400");
      else if (zoomMode === "400") setZoomMode("200");
      else if (zoomMode === "200") setZoomMode("100");
      else if (zoomMode === "100") setZoomMode("fit");
    }
  };

  const resetPan = () => {
    setPanOffset({ x: 0, y: 0 });
  };

  return (
    <div className="min-h-screen bg-win-teal font-win selection:bg-win-blue selection:text-white flex flex-col items-center justify-center p-1 pb-14 sm:p-3 sm:pb-16">
      
      {/* Main OS Window */}
      <div className="w-full max-w-[1400px] bg-win-bg win-outset flex flex-col shadow-2xl">
        
        {/* Title Bar */}
        <div className="win-titlebar select-none">
          <Cpu size={16} className="text-yellow-300" />
          <span className="text-sm font-bold mr-auto tracking-wide flex items-center gap-1.5">
            RetroPixel Studio 95
          </span>
          <div className="flex gap-1">
            <button 
              onClick={() => setViewLayout(viewLayout === "split" ? "output_full" : "split")} 
              title="Toggle Fullscreen Output View"
              className="w-6 h-6 bg-win-bg win-outset flex items-center justify-center hover:bg-gray-200 active:win-inset"
            >
              <Maximize2 size={12} className="text-black" />
            </button>
            <button onClick={reset} className="w-6 h-6 bg-win-bg win-outset flex items-center justify-center hover:bg-red-500 hover:text-white active:win-inset">
              <X size={12} className="text-black" />
            </button>
          </div>
        </div>

        {/* Menu Bar */}
        <div className="flex px-2 py-1 border-b border-win-border-dark text-[13px] min-h-8 items-center gap-x-3 gap-y-1 bg-win-bg select-none flex-wrap">
          <button className="px-1 hover:bg-win-blue hover:text-white" onClick={() => fileInputRef.current?.click()}>開啟圖片</button>
          <button className="px-1 hover:bg-win-blue hover:text-white" onClick={applyRetroEffect}>重新算圖</button>
          <button className="px-1 hover:bg-win-blue hover:text-white" onClick={reset}>清除</button>

          <div className="ml-auto text-[11px] text-gray-700 hidden sm:flex items-center gap-1.5">
            <Layers size={13} className="text-win-blue" />
            <span>故障圖層 {activeLayers.length} / {layers.length} 層生效</span>
          </div>
        </div>

        {/* 控制區：一格一區，不要全部擠成一排 */}
        <div className="p-2 border-b border-win-border-dark flex flex-col gap-2 bg-win-bg text-[13px]">

          {/* 檔案輸入框放在這層：以前藏在左邊預覽區裡，切到滿版就整個消失、按了沒反應 */}
          <input type="file" ref={fileInputRef} onChange={handleFileChange} accept="image/*" className="hidden" />

          <Group title="效果組合包" icon={<Sparkles size={12} />}>
            {PRESETS.map((preset) => (
              <button
                key={preset.name}
                onClick={() => applyPreset(preset)}
                title={preset.hint + "（再按一次換一組隨機變化）"}
                className={`px-2 py-1 win-outset text-[12px] font-bold flex items-center gap-1 active:win-inset ${
                  activePreset === preset.name ? "bg-win-blue text-white" : "bg-win-bg hover:bg-yellow-100"
                }`}
              >
                <Dice5 size={12} className={activePreset === preset.name ? "text-yellow-300" : "text-red-700"} />
                {preset.name}
              </button>
            ))}
            <span className="text-[11px] text-gray-600 ml-auto hidden md:inline">
              按一下套用，再按一次換一組隨機變化（大方向一樣）
            </span>
          </Group>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2 items-start">

            <Group title="檔案" icon={<Save size={12} />}>
              <button
                onClick={() => fileInputRef.current?.click()}
                className="px-2.5 py-1 win-outset flex items-center gap-1 text-[12px] bg-win-bg active:win-inset font-bold hover:bg-gray-50"
              >
                <Upload size={13} /> 開啟圖片
              </button>
              <button
                onClick={applyRetroEffect}
                disabled={!file || isProcessing}
                className="px-3 py-1 win-outset flex items-center gap-1.5 text-[12px] bg-win-blue text-white active:win-inset disabled:opacity-50 font-bold"
              >
                <RefreshCw size={13} className={isProcessing ? "animate-spin" : ""} />
                {isProcessing ? "算圖中…" : "重新算圖"}
              </button>
            </Group>

            <Group title="點陣化" icon={<Cpu size={12} />} className="lg:col-span-2">
              <Field label="解析度">
                <input
                  type="range" min="0.05" max="1.0" step="0.05"
                  value={pixelScale}
                  onChange={(e) => setPixelScale(Number(e.target.value))}
                  title="往左越低解析度，像素顆粒越大"
                  className="w-20 h-3"
                />
                <span className="text-[11px] w-9 text-right font-mono font-bold text-gray-800">{(pixelScale * 100).toFixed(0)}%</span>
              </Field>

              <Field label="對比">
                <input
                  type="range" min="0.5" max="3.0" step="0.1"
                  value={contrast}
                  onChange={(e) => setContrast(Number(e.target.value))}
                  className="w-16 h-3"
                />
                <span className="text-[11px] w-7 text-right font-mono font-bold text-gray-800">{contrast.toFixed(1)}</span>
              </Field>

              <Field label="黑白臨界">
                <input
                  type="range" min="1" max="254" step="1"
                  value={bitmapThreshold}
                  disabled={colorDepth === "full"}
                  onChange={(e) => setBitmapThreshold(Number(e.target.value))}
                  title="往左更多白、往右更多黑（128 = 中點）。全彩模式用不到"
                  className="w-20 h-3 disabled:opacity-40"
                />
                <span className="text-[11px] w-7 text-right font-mono font-bold text-gray-800">{bitmapThreshold}</span>
              </Field>

              <Field label="色階">
                <select
                  value={colorDepth}
                  onChange={(e) => setColorDepth(e.target.value as ColorDepth)}
                  className="text-[12px] bg-white win-inset px-1 py-0.5 outline-none font-bold"
                >
                  <option value="1bit">1-bit 純黑白</option>
                  <option value="2bit">2-bit CGA 四階</option>
                  <option value="4bit">4-bit EGA 十六階</option>
                  <option value="full">全彩 24-bit</option>
                </select>
              </Field>

              <Field label="網點">
                <select
                  value={ditherType}
                  onChange={(e) => setDitherType(e.target.value as DitherType)}
                  className="text-[12px] bg-white win-inset px-1 py-0.5 outline-none font-bold"
                >
                  <option value="ordered">規則網點 Bayer</option>
                  <option value="floyd">誤差擴散 Floyd</option>
                  <option value="none">不加網點</option>
                </select>
              </Field>
            </Group>

            <Group title="畫面配色" icon={<Palette size={12} />} bodyClass="flex flex-col gap-1.5">
              <select
                value={paletteMode}
                onChange={(e) => setPaletteMode(e.target.value as PaletteType)}
                className="text-[12px] bg-white win-inset px-1 py-0.5 outline-none font-bold w-full"
              >
                <option value="default">原色 / 黑白</option>
                <option value="amber_bios">琥珀橙 CRT</option>
                <option value="matrix_green">終端機綠</option>
                <option value="cga_cyber">CGA 青桃粉</option>
                <option value="gameboy">掌機灰綠</option>
                <option value="plasma_vhs">VHS 霓虹紫藍</option>
                <option value="custom">自選色票（自己挑顏色）</option>
              </select>

              {paletteMode === "custom" && (
                <div className="flex items-center gap-1 flex-wrap">
                  {customColors.map((c, i) => (
                    <span key={i} className="relative inline-flex">
                      <input
                        type="color"
                        value={c}
                        onChange={(e) => setColorAt(i, e.target.value)}
                        title="點一下換顏色"
                        className="w-8 h-7 win-inset bg-white p-0 cursor-pointer"
                      />
                      {customColors.length > 2 && (
                        <button
                          onClick={() => removeColor(i)}
                          title="刪掉這個顏色"
                          className="absolute -top-1.5 -right-1.5 w-4 h-4 win-outset bg-win-bg flex items-center justify-center hover:bg-red-500 hover:text-white"
                        >
                          <X size={9} />
                        </button>
                      )}
                    </span>
                  ))}
                  {customColors.length < 8 && (
                    <button
                      onClick={addColor}
                      title="加一個顏色（最多 8 個）"
                      className="w-8 h-7 win-outset bg-win-bg flex items-center justify-center hover:bg-yellow-100 active:win-inset"
                    >
                      <Plus size={12} />
                    </button>
                  )}
                  <span className="w-full text-[10px] text-gray-600 leading-tight">
                    顏色會自動照明暗排序：深的去暗部、亮的去亮部
                  </span>
                </div>
              )}

              <label className="flex items-center gap-1.5 text-[11px] font-bold text-gray-700">
                <input
                  type="checkbox"
                  checked={showScanlinesOverlay}
                  onChange={(e) => setShowScanlinesOverlay(e.target.checked)}
                  className="w-3.5 h-3.5"
                />
                預覽疊掃描線（只影響畫面，不會存進檔案）
              </label>
            </Group>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-4 gap-2 items-start">

            <Group
              title="故障圖層"
              icon={<Zap size={12} className="text-red-700" />}
              className="lg:col-span-3"
              bodyClass="flex flex-col gap-1"
            >
              <div className="flex flex-col gap-1 max-h-[196px] overflow-y-auto pr-0.5">
                {layers.map((layer, i) => (
                  <LayerRow
                    key={layer.id}
                    layer={layer}
                    index={i}
                    canRemove={layers.length > 1}
                    onChange={(patch) => patchLayer(layer.id, patch)}
                    onRemove={() => removeLayer(layer.id)}
                    onReroll={() => rerollLayer(layer.id)}
                  />
                ))}
              </div>

              <div className="flex items-center gap-2 flex-wrap pt-0.5">
                <button
                  onClick={addLayer}
                  disabled={layers.length >= MAX_LAYERS}
                  className="px-2.5 py-1 win-outset bg-yellow-100 hover:bg-yellow-200 text-[12px] font-bold flex items-center gap-1 active:win-inset disabled:opacity-40"
                >
                  <Plus size={13} /> 新增圖層
                </button>
                <button
                  onClick={randomizeBothSeeds}
                  className="px-2.5 py-1 win-outset bg-win-bg hover:bg-gray-100 text-[12px] font-bold flex items-center gap-1 active:win-inset"
                >
                  <Dice5 size={13} className="text-red-700" /> 全部重骰
                </button>
                <span className="text-[11px] text-gray-600 ml-auto">
                  由上往下依序疊，最多 {MAX_LAYERS} 層
                </span>
              </div>
            </Group>

            <Group title="匯出" icon={<FileDown size={12} />} bodyClass="flex flex-col gap-1.5">
              <Field label="尺寸">
                <select
                  value={exportSizeMode}
                  onChange={(e) => setExportSizeMode(e.target.value as ExportSizeMode)}
                  className="text-[12px] bg-white win-inset px-1 py-0.5 outline-none font-bold flex-1"
                >
                  <option value="original">原圖大小</option>
                  <option value="native_low">點陣原尺寸（小圖）</option>
                  <option value="2x">2 倍放大</option>
                  <option value="4x">4 倍放大</option>
                </select>
              </Field>
              <Field label="格式">
                <select
                  value={exportFormat}
                  onChange={(e) => setExportFormat(e.target.value as ExportFormat)}
                  className="text-[12px] bg-white win-inset px-1 py-0.5 outline-none font-bold flex-1"
                >
                  <option value="png">PNG 無損</option>
                  <option value="jpeg">JPG</option>
                  <option value="bmp">BMP 90 年代點陣圖</option>
                </select>
              </Field>
            </Group>
          </div>

        </div>

        {/* Desktop Workspace: Dual Pane / 1:1 Pixel Inspection View */}
        <div className="flex flex-1 min-h-[560px] overflow-hidden bg-gray-200">
          <main className="flex-1 p-2 sm:p-3 overflow-hidden flex flex-col">
            <div className={`grid gap-2 sm:gap-3 h-full ${viewLayout === 'split' ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1'}`}>
              
              {/* Source Buffer (Hidden if output_full) */}
              {viewLayout !== "output_full" && (
                <div className="flex flex-col gap-1 min-h-[400px]">
                  <div className="text-[12px] font-bold uppercase text-win-blue flex items-center justify-between px-1 bg-gray-100 py-1 win-inset">
                    <span className="flex items-center gap-1.5"><Layout size={14} /> 原圖 SOURCE</span>
                    {sourceDimensions && (
                      <span className="text-[11px] text-gray-700 font-mono font-bold">
                        {sourceDimensions.width} × {sourceDimensions.height} px
                      </span>
                    )}
                  </div>
                  
                  <div 
                    onDrop={onDrop}
                    onDragOver={(e) => e.preventDefault()}
                    onClick={() => !file && fileInputRef.current?.click()}
                    className="flex-1 bg-white win-inset flex items-center justify-center relative group cursor-pointer overflow-hidden p-2 min-h-[340px]"
                  >
                     {!file ? (
                       <div className="flex flex-col items-center gap-3 text-win-border-dark p-6 text-center">
                          <div className="w-12 h-12 win-outset bg-win-bg flex items-center justify-center text-win-blue">
                            <Upload size={28} />
                          </div>
                          <div className="space-y-1">
                            <p className="text-sm font-bold text-gray-800">把圖拖進來</p>
                            <p className="text-[12px] text-gray-500 font-mono">支援 PNG / JPG / WEBP</p>
                          </div>
                          <button 
                            onClick={(e) => { e.stopPropagation(); fileInputRef.current?.click(); }}
                            className="px-3 py-1.5 win-outset bg-win-bg text-[12px] font-bold hover:bg-gray-100"
                          >
                            選擇檔案…
                          </button>
                       </div>
                     ) : (
                       <div className="relative w-full h-full flex items-center justify-center overflow-auto">
                         <img 
                          src={preview!} 
                          className="max-w-full max-h-[460px] object-contain shadow-sm"
                          alt="原圖" 
                         />
                       </div>
                     )}
                  </div>
                </div>
              )}

              {/* VGA / CRT Glitch & 1:1 Pixel Output Viewport */}
              <div className="flex flex-col gap-1 min-h-[400px] flex-1">
                
                {/* Viewport Control Bar with 1:1 Actual Pixel Zoom */}
                <div className="text-[12px] font-bold uppercase text-win-blue flex items-center justify-between px-1 bg-gray-100 py-1 win-inset flex-wrap gap-1">
                  <div className="flex items-center gap-1.5 text-red-900">
                    <Monitor size={14} className="text-red-700" /> 
                    <span>成品 OUTPUT</span>
                    {lowResDimensions && (
                      <span className="text-[11px] bg-gray-800 text-green-400 px-1 py-0.2 font-mono">
                        VRAM: {lowResDimensions.width}×{lowResDimensions.height}
                      </span>
                    )}
                  </div>

                  {/* 1:1 Actual Zoom Controls */}
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => setViewLayout(viewLayout === "split" ? "output_full" : "split")}
                      title="左右對照原圖 / 只看成品"
                      className="px-1.5 py-0.5 win-outset text-[11px] font-bold bg-win-bg hover:bg-gray-100 active:win-inset"
                    >
                      {viewLayout === "split" ? "切成滿版" : "切回對照"}
                    </button>
                    <span className="text-[11px] text-gray-600 font-bold pl-1">縮放:</span>
                    
                    <button 
                      onClick={() => setZoomMode("fit")}
                      title="Fit entire image to window"
                      className={`px-1.5 py-0.5 win-outset text-[11px] font-bold ${zoomMode === 'fit' ? 'bg-win-blue text-white' : 'bg-win-bg text-black'}`}
                    >
                      FIT
                    </button>
                    
                    <button 
                      onClick={() => { setZoomMode("100"); resetPan(); }}
                      title="View at exact 1:1 physical pixel scale (zero downscale blur!)"
                      className={`px-2 py-0.5 win-outset text-[11px] font-bold inline-flex items-center gap-1 ${zoomMode === '100' ? 'bg-win-blue text-white' : 'bg-yellow-200 text-black border-win-blue'}`}
                    >
                      1:1 原寸
                    </button>

                    <button 
                      onClick={() => { setZoomMode("200"); resetPan(); }}
                      title="2X Pixel magnification"
                      className={`px-1.5 py-0.5 win-outset text-[11px] font-bold ${zoomMode === '200' ? 'bg-win-blue text-white' : 'bg-win-bg text-black'}`}
                    >
                      200%
                    </button>

                    <button 
                      onClick={() => { setZoomMode("400"); resetPan(); }}
                      title="4X Pixel matrix inspection"
                      className={`px-1.5 py-0.5 win-outset text-[11px] font-bold ${zoomMode === '400' ? 'bg-win-blue text-white' : 'bg-win-bg text-black'}`}
                    >
                      400%
                    </button>

                    <button 
                      onClick={() => { setZoomMode("800"); resetPan(); }}
                      title="8X Extreme bit matrix inspection"
                      className={`px-1.5 py-0.5 win-outset text-[11px] font-bold ${zoomMode === '800' ? 'bg-win-blue text-white' : 'bg-win-bg text-black'}`}
                    >
                      800%
                    </button>

                    {zoomMode !== "fit" && (
                      <button 
                        onClick={resetPan}
                        title="Reset Pan Position"
                        className="px-1.5 py-0.5 win-outset text-[11px] bg-win-bg text-gray-800 hover:bg-gray-100"
                      >
                        歸位
                      </button>
                    )}
                  </div>
                </div>

                {/* Main Viewport Container */}
                <div 
                  ref={outputViewportRef}
                  onWheel={handleWheel}
                  onMouseDown={handleMouseDown}
                  onMouseMove={handleMouseMove}
                  onMouseUp={handleMouseUp}
                  onMouseLeave={handleMouseUp}
                  className={`flex-1 win-inset alpha-checkerboard flex items-center justify-center relative overflow-hidden p-0 select-none min-h-[400px] ${zoomMode !== 'fit' ? (isDragging ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-default'}`}
                >
                  
                  {/* CRT Scanline Overlay Texture (Optional) */}
                  {showScanlinesOverlay && (
                    <div className="absolute inset-0 crt-scanlines pointer-events-none z-20 opacity-30" />
                  )}

                  {/* Zoom Level & Mode HUD */}
                  <div className="absolute top-2 left-2 z-30 bg-black/80 text-green-400 font-mono text-[11px] px-2 py-1 border border-green-700/50 shadow flex items-center gap-2 pointer-events-none">
                    <span className="inline-block w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse"></span>
                    <span>{zoomMode === "fit" ? "縮放：自動適應視窗" : `縮放：${zoomMode}%（原始像素真實比例）`}</span>
                    {zoomMode !== "fit" && <span className="text-gray-400 inline-flex items-center gap-1">| <Mouse size={12} /> 滾輪縮放 / 拖曳平移</span>}
                  </div>

                  {/* Hold Space to Compare Tooltip */}
                  {file && processedUrl && (
                    <div className="absolute top-2 right-2 z-30 flex items-center gap-1">
                      <button
                        onMouseDown={() => setIsHoldingOriginal(true)}
                        onMouseUp={() => setIsHoldingOriginal(false)}
                        onMouseLeave={() => setIsHoldingOriginal(false)}
                        className="bg-black/80 text-yellow-300 hover:text-white font-mono text-[11px] px-2 py-1 border border-yellow-600/50 shadow flex items-center gap-1 active:bg-yellow-600 active:text-black cursor-pointer"
                        title="按住此按鈕可即時對照原圖"
                      >
                        <Eye size={12} /> [按住對照原圖]
                      </button>
                    </div>
                  )}

                  <AnimatePresence mode="wait">
                    {isProcessing ? (
                      <motion.div key="p" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="flex flex-col items-center gap-2 text-win-bg z-30">
                        <RefreshCw size={32} className="animate-spin text-yellow-400" />
                        <span className="text-[13px] font-mono tracking-widest text-green-400 animate-pulse font-bold">
                          [VRAM 運算中…]
                        </span>
                        <span className="text-[11px] text-gray-400 font-mono">套用 {activeLayers.length} 層故障特效</span>
                      </motion.div>
                    ) : processedUrl ? (
                      <div className="w-full h-full flex items-center justify-center relative overflow-hidden">
                        
                        {/* The Actual Scaled / 1:1 Pixel Canvas Image */}
                        <div 
                          style={{
                            transform: zoomMode === "fit" 
                              ? "none" 
                              : `translate(${panOffset.x}px, ${panOffset.y}px) scale(${getDisplayZoom()})`,
                            transformOrigin: "center center",
                            transition: isDragging ? "none" : "transform 0.15s ease-out"
                          }}
                          className="flex items-center justify-center"
                        >
                          <img 
                            src={isHoldingOriginal ? preview! : processedUrl} 
                            style={{
                              maxWidth: zoomMode === "fit" ? "100%" : "none",
                              maxHeight: zoomMode === "fit" ? "420px" : "none",
                              imageRendering: "pixelated"
                            }}
                            className="pixelated shadow-2xl pointer-events-none select-none"
                            alt="成品" 
                          />
                        </div>

                      </div>
                    ) : (
                      <div className="flex flex-col items-center gap-2 text-win-border-dark/60 z-30 p-6 text-center">
                        <Monitor size={56} strokeWidth={1} className="text-gray-600" />
                        <span className="text-[12px] font-mono text-gray-400 font-bold">等待輸入圖片</span>
                        <span className="text-[11px] text-gray-600">開一張圖，上面的控制區一改就會自動重算</span>
                      </div>
                    )}
                  </AnimatePresence>
                </div>

                {/* Bottom Action Row: Download and Quick Reroll */}
                {processedUrl && (
                  <div className="flex items-center gap-2 mt-1 bg-gray-100 p-1 win-inset flex-wrap">
                    <a 
                      href={processedUrl}
                      download={`retro_bitmap_${ditherType}_${colorDepth}_${Date.now()}.${exportFormat === 'jpeg' ? 'jpg' : exportFormat}`}
                      className="px-4 py-1.5 win-outset bg-yellow-200 hover:bg-yellow-300 text-black text-sm font-bold flex items-center gap-1.5 shadow active:win-inset"
                    >
                      <FileDown size={16} className="text-win-blue" />
                      下載 {exportFormat.toUpperCase()} {renderDimensions ? `(${renderDimensions.width}×${renderDimensions.height} px)` : ""}
                    </a>

                    <button 
                      onClick={randomizeBothSeeds}
                      title="所有故障圖層都換一組隨機圖樣"
                      className="px-3 py-1.5 win-outset bg-win-bg text-black text-sm font-bold hover:bg-gray-100 flex items-center gap-1 active:win-inset"
                    >
                      <Dice5 size={16} className="text-red-700" /> 全部重骰
                    </button>

                    <div className="ml-auto text-[11px] text-gray-600 font-mono hidden sm:flex items-center gap-1">
                      目前疊了 {activeLayers.length} 層故障特效
                    </div>
                  </div>
                )}

              </div>

            </div>
          </main>
        </div>

        {/* Status Bar */}
        <div className="h-8 bg-win-bg border-t border-win-border-dark flex items-center px-1.5 gap-2 text-[12px] select-none">
          <div className="flex-1 win-inset px-2 truncate flex items-center gap-2">
            <span className="inline-block w-2 h-2 rounded-full bg-green-600"></span>
            {error ? (
              <span className="text-red-700 font-bold">{error}</span>
            ) : file ? (
              <span><b>{file.name}</b> ｜ 解析度 {(pixelScale * 100).toFixed(0)}% ｜ 色階 {colorDepth} ｜ 故障圖層 {activeLayers.length} 層</span>
            ) : (
              "系統就緒。開一張圖，改設定就會自動重算。"
            )}
          </div>
          
          <div className="w-44 win-inset px-2 flex justify-between font-mono font-bold text-gray-800">
            <span className="text-gray-600">輸出:</span>
            <span>{renderDimensions ? `${renderDimensions.width}×${renderDimensions.height} px` : "0×0"}</span>
          </div>

          <div className="w-32 win-inset px-2 font-mono text-gray-700 text-[11px] truncate" title="每一層的隨機圖樣編號">
            {activeLayers.length ? activeLayers.map((l) => "#" + (l.seed % 1000)).join(" ") : "無特效"}
          </div>
        </div>
      </div>

      {/* Taskbar — was z-[-1], which painted it behind the page background so it never showed */}
      <div className="fixed bottom-0 left-0 right-0 h-11 bg-win-bg border-t-2 border-win-border-light flex items-center p-1 px-2 z-50 select-none">
        <a
          href="/"
          className="px-3 bg-win-bg win-outset flex items-center gap-2 font-bold italic h-full cursor-pointer hover:bg-gray-200 text-sm no-underline text-black active:win-inset"
        >
           <Home size={16} /> HOME
        </a>
        <a
          href="https://baybay030.github.io"
          target="_blank"
          rel="noopener noreferrer"
          className="ml-2 px-2.5 win-outset h-full bg-win-bg flex items-center text-[12px] font-mono text-black no-underline hover:bg-gray-200 active:win-inset shrink-0"
        >
           ⊹ 𝘽🜁𝙔𝘽🜁𝙔
        </a>
        <div className="ml-2 px-2.5 win-inset h-full bg-win-bg hidden md:flex items-center text-[12px] font-mono text-win-border-dark">
           BIOS v4.51PG VRAM EMULATOR
        </div>
        <div className="ml-auto px-3 win-inset h-full bg-win-bg hidden sm:flex items-center text-[12px] font-mono text-win-border-dark">
           {new Date().toLocaleTimeString()}
        </div>
      </div>

      {/* Range Slider & Custom Scrollbar styling */}
      <style dangerouslySetInnerHTML={{ __html: `
        body {
          cursor: auto;
        }
        input[type='range'] {
          -webkit-appearance: none;
          background: #808080;
          border: 1px inset #fff;
          outline: none;
        }
        input[type='range']::-webkit-slider-thumb {
          -webkit-appearance: none;
          width: 10px;
          height: 16px;
          background: #C0C0C0;
          border: 2px outset #fff;
          cursor: pointer;
        }
      `}} />
    </div>
  );
}
