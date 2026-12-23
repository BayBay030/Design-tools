// 透明背景 WebM 產生器
//
// 為什麼不用 MediaRecorder：它是「即時錄影」，每格的時間會飄，檔案裡也沒寫影格率，
// 剪輯軟體會判成 1000 fps；透明的地方又固定是黑色，不認透明的播放器就會看到黑底。
//
// 這裡改成逐格編碼：
//   1. 彩色一條、透明度一條（灰階），各自用 VP9 編碼，時間自己指定
//   2. 再組成一個 WebM 檔（WebM 的透明本來就是這樣存的）
// 彩色那條在全透明的地方填白色，所以不認透明的播放器會看到白底。

type Bytes = Uint8Array;

interface EncodedFrame {
  timeMs: number;
  key: boolean;
  data: Bytes;
}

interface Options {
  images: HTMLImageElement[];
  width: number;
  height: number;
  interval: number; // 每張停幾秒
  loops: number; // 整段重複幾次
  onProgress?: (ratio: number) => void;
}

const CODEC = 'vp09.00.62.08';
const QUANTIZER = 22; // 0~63，越小畫質越好、檔案越大
const WHITE = [255, 255, 255];

/** 挑一個能讓每張圖停留時間一樣長的常見影格率。 */
function pickFps(interval: number): number {
  const even = [30, 25, 50, 60].find((fps) => {
    const n = interval * fps;
    return n > 0.999 && Math.abs(n - Math.round(n)) < 1e-6;
  });
  return even ?? 60;
}

async function pickConfig(width: number, height: number, fps: number): Promise<VideoEncoderConfig | null> {
  if (typeof VideoEncoder === 'undefined') return null;
  const base = { codec: CODEC, width, height, framerate: fps, latencyMode: 'quality' as const };
  const candidates: VideoEncoderConfig[] = [
    { ...base, bitrateMode: 'quantizer' },
    { ...base, bitrateMode: 'variable', bitrate: Math.round(width * height * fps * 0.2) },
  ];
  for (const config of candidates) {
    try {
      if ((await VideoEncoder.isConfigSupported(config)).supported) return config;
    } catch {
      // 這組不支援，試下一組
    }
  }
  return null;
}

/** RGBA → 彩色 I420（BT.709）＋ 透明度 I420（亮度 = 透明度）。 */
function toPlanes(rgba: Uint8ClampedArray, w: number, h: number) {
  const cw = w / 2;
  const ch = h / 2;
  const size = w * h;
  const color = new Uint8Array(size + 2 * cw * ch);
  const alpha = new Uint8Array(size + 2 * cw * ch).fill(128, size);
  const luma = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

  for (let p = 0, i = 0; p < size; p++, i += 4) {
    const a = rgba[i + 3];
    const y = a === 0 ? luma(WHITE[0], WHITE[1], WHITE[2]) : luma(rgba[i], rgba[i + 1], rgba[i + 2]);
    alpha[p] = a;
    color[p] = 16.5 + (219 / 255) * y;
  }

  // 色度每 2x2 共用一格：用透明度加權平均，邊緣才不會混進背景的顏色
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      let [r, g, b, sum] = [0, 0, 0, 0];
      for (let k = 0; k < 4; k++) {
        const i = 4 * ((2 * y + (k >> 1)) * w + 2 * x + (k & 1));
        const a = rgba[i + 3];
        r += a * rgba[i];
        g += a * rgba[i + 1];
        b += a * rgba[i + 2];
        sum += a;
      }
      [r, g, b] = sum ? [r / sum, g / sum, b / sum] : WHITE;
      const l = luma(r, g, b);
      const c = size + y * cw + x;
      color[c] = 128.5 + ((224 / 255) * (b - l)) / 1.8556;
      color[c + cw * ch] = 128.5 + ((224 / 255) * (r - l)) / 1.5748;
    }
  }
  return { color, alpha };
}

/**
 * Chrome 的 VP9 編碼器不寫色彩欄位（填 0 = 未指定），有些播放器會猜錯而偏色。
 * 那個欄位是關鍵格開頭沒壓縮的 3 個位元，直接填成 2（BT.709）。
 */
function tagBt709(frame: Bytes) {
  if (frame[1] === 0x49 && frame[2] === 0x83 && frame[3] === 0x42) {
    frame[4] = (frame[4] & 0x1f) | (2 << 5);
  }
}

/** 瀏覽器不支援逐格編碼時回傳 null，由呼叫端改用舊方法。 */
export async function encodeTransparentWebm(options: Options): Promise<Blob | null> {
  const { images, interval, loops, onProgress } = options;
  // 影片邊長要是偶數，奇數就多一條透明邊
  const width = options.width + (options.width % 2);
  const height = options.height + (options.height % 2);
  const fps = pickFps(interval);
  const config = await pickConfig(width, height, fps);
  if (!config) return null;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Could not get canvas context');

  const planesOf = (img: HTMLImageElement) => {
    const scale = Math.min(options.width / img.width, options.height / img.height);
    const w = img.width * scale;
    const h = img.height * scale;
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(img, (options.width - w) / 2, (options.height - h) / 2, w, h);
    return toPlanes(ctx.getImageData(0, 0, width, height).data, width, height);
  };

  let failure: unknown = null;
  const open = (out: EncodedFrame[]) => {
    const encoder = new VideoEncoder({
      output: (chunk) => {
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        out.push({ timeMs: Math.round(chunk.timestamp / 1000), key: chunk.type === 'key', data });
      },
      error: (e) => {
        failure = e;
      },
    });
    encoder.configure(config);
    return encoder;
  };
  // 等編碼器消化一點再繼續餵；計時器只是保險，避免編碼器出錯時卡死
  const drain = (encoder: VideoEncoder) =>
    new Promise<void>((resolve) => {
      encoder.addEventListener('dequeue', () => resolve(), { once: true });
      setTimeout(resolve, 200);
    });

  const total = Math.max(1, Math.round(images.length * interval * loops * fps));
  const color: EncodedFrame[] = [];
  const alpha: EncodedFrame[] = [];
  const encoders = [open(color), open(alpha)];

  try {
    let shown = -1;
    let planes = { color: new Uint8Array(), alpha: new Uint8Array() };
    for (let n = 0; n < total; n++) {
      const index = Math.floor((n + 1e-6) / (fps * interval)) % images.length;
      if (index !== shown) {
        planes = planesOf(images[index]);
        shown = index;
      }
      const encodeOptions = { keyFrame: n % (fps * 2) === 0, vp9: { quantizer: QUANTIZER } };
      [planes.color, planes.alpha].forEach((data, i) => {
        const frame = new VideoFrame(data, {
          format: 'I420',
          codedWidth: width,
          codedHeight: height,
          timestamp: Math.round((n * 1e6) / fps),
          duration: Math.round(1e6 / fps),
          colorSpace: { matrix: 'bt709', primaries: 'bt709', transfer: 'bt709', fullRange: false },
        });
        encoders[i].encode(frame, encodeOptions as VideoEncoderEncodeOptions);
        frame.close();
      });
      for (const encoder of encoders) {
        while (encoder.encodeQueueSize > 8 && !failure) await drain(encoder);
      }
      if (failure) throw failure;
      onProgress?.((n + 1) / total);
    }
    await Promise.all(encoders.map((encoder) => encoder.flush()));
    if (failure) throw failure;
  } finally {
    encoders.forEach((encoder) => encoder.state !== 'closed' && encoder.close());
  }

  if (color.length !== total || alpha.length !== total || color.some((f, i) => f.key !== alpha[i].key)) {
    throw new Error('影格數量對不上，請再試一次');
  }
  color.filter((f) => f.key).forEach((f) => tagBt709(f.data));
  return muxWebm(width, height, fps, color, alpha);
}

// ---------------------------------------------------------------- WebM 檔案格式

function concat(parts: Bytes[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

function bigEndian(value: number, minLength = 1): Bytes {
  const bytes: number[] = [];
  for (let v = value; v > 0 || bytes.length < minLength; v = Math.floor(v / 256)) bytes.unshift(v % 256);
  return new Uint8Array(bytes);
}

function sizeField(size: number): Bytes {
  let length = 1;
  while (size >= 2 ** (7 * length) - 1) length++;
  const out = bigEndian(size, length);
  out[0] |= 0x80 >> (length - 1);
  return out;
}

const element = (id: number, ...content: Bytes[]) => {
  const body = concat(content);
  return concat([bigEndian(id), sizeField(body.length), body]);
};
const uint = (id: number, value: number, length = 1) => element(id, bigEndian(value, length));
const text = (id: number, value: string) => element(id, new TextEncoder().encode(value));

function muxWebm(width: number, height: number, fps: number, color: EncodedFrame[], alpha: EncodedFrame[]): Blob {
  const duration = new Uint8Array(8);
  new DataView(duration.buffer).setFloat64(0, (color.length * 1000) / fps);

  const header = element(
    0x1a45dfa3,
    uint(0x4286, 1), uint(0x42f7, 1), uint(0x42f2, 4), uint(0x42f3, 8),
    text(0x4282, 'webm'), uint(0x4287, 4), uint(0x4285, 2),
  );
  const info = element(
    0x1549a966,
    uint(0x2ad7b1, 1000000), // 時間單位：毫秒
    element(0x4489, duration),
    text(0x4d80, 'Design Gadgets'), text(0x5741, 'gif-maker'),
  );
  const colour = element(
    0x55b0,
    uint(0x55b1, 1), uint(0x55b2, 8), uint(0x55b3, 1), uint(0x55b4, 1),
    uint(0x55b9, 1), uint(0x55ba, 1), uint(0x55bb, 1), // BT.709
  );
  const tracks = element(
    0x1654ae6b,
    element(
      0xae,
      uint(0xd7, 1), uint(0x73c5, 1), uint(0x83, 1), uint(0x9c, 0),
      uint(0x23e383, Math.round(1e9 / fps)), // 影格率
      text(0x86, 'V_VP9'),
      element(0xe0, uint(0xb0, width), uint(0xba, height), uint(0x53c0, 1), colour), // 0x53c0 = 有透明
    ),
  );

  // 每個關鍵格開一段新的 cluster
  const clusters: { timeMs: number; blocks: Bytes[] }[] = [];
  color.forEach((frame, i) => {
    if (frame.key) clusters.push({ timeMs: frame.timeMs, blocks: [uint(0xe7, frame.timeMs)] });
    const cluster = clusters[clusters.length - 1];
    const offset = frame.timeMs - cluster.timeMs;
    const group = [
      element(0xa1, new Uint8Array([0x81, offset >> 8, offset & 0xff, 0]), frame.data),
      element(0x75a1, element(0xa6, uint(0xee, 1), element(0xa5, alpha[i].data))),
    ];
    if (!frame.key) {
      const reference = new Uint8Array(2);
      new DataView(reference.buffer).setInt16(0, color[i - 1].timeMs - frame.timeMs);
      group.push(element(0xfb, reference));
    }
    cluster.blocks.push(element(0xa0, ...group));
  });
  const clusterBytes = clusters.map((c) => element(0x1f43b675, ...c.blocks));

  // 目錄（讓播放器能跳轉）。位置一律用 8 位元組，長度才不會隨內容改變
  const seekHead = (positions: number[]) =>
    element(
      0x114d9b74,
      ...[0x1549a966, 0x1654ae6b, 0x1c53bb6b].map((id, i) =>
        element(0x4dbb, element(0x53ab, bigEndian(id)), uint(0x53ac, positions[i], 8)),
      ),
    );
  const cues = (positions: number[]) =>
    element(
      0x1c53bb6b,
      ...clusters.map((c, i) =>
        element(0xbb, uint(0xb3, c.timeMs, 8), element(0xb7, uint(0xf7, 1), uint(0xf1, positions[i], 8))),
      ),
    );
  const infoAt = seekHead([0, 0, 0]).length;
  const tracksAt = infoAt + info.length;
  const cuesAt = tracksAt + tracks.length;
  let at = cuesAt + cues(clusters.map(() => 0)).length;
  const clusterAt = clusterBytes.map((c) => {
    const start = at;
    at += c.length;
    return start;
  });

  const segment = element(
    0x18538067,
    seekHead([infoAt, tracksAt, cuesAt]), info, tracks, cues(clusterAt), ...clusterBytes,
  );
  return new Blob([header, segment], { type: 'video/webm' });
}
