import React, { useEffect, useRef, useState } from 'react';
import { loadImage } from '../../lib/utils';

interface Props {
  frames: { url: string }[];
  interval: number; // 每張停幾秒
  background: string | null; // null = 透明
  hardEdges: boolean; // GIF 的透明只有「有」或「沒有」，沒有半透明
}

const MAX_SIZE = 640; // 預覽用不到原尺寸，縮小播起來比較順

/** 直接在畫面上播放圖片序列，不產生任何檔案。 */
export function LivePreview({ frames, interval, background, hardEdges }: Props) {
  const boxRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const counterRef = useRef<HTMLSpanElement>(null);
  const position = useRef(0); // 播到第幾張（含小數）。記在這裡，改速度時才能接著播、不會跳回第一張
  const [stills, setStills] = useState<HTMLCanvasElement[]>([]);
  const [failed, setFailed] = useState(false);

  // 手機版面板在下面，按了預覽要自己捲過去才看得到
  useEffect(() => {
    boxRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, []);

  // 圖片、順序或背景改了才重新準備畫面；只改速度不用
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const images = await Promise.all(frames.map((f) => loadImage(f.url)));
      if (cancelled) return;
      const shrink = Math.min(1, MAX_SIZE / Math.max(images[0].width, images[0].height));
      const width = Math.max(1, Math.round(images[0].width * shrink));
      const height = Math.max(1, Math.round(images[0].height * shrink));

      setStills(
        images.map((img) => {
          const still = document.createElement('canvas');
          still.width = width;
          still.height = height;
          const ctx = still.getContext('2d', { willReadFrequently: hardEdges })!;
          if (background) {
            ctx.fillStyle = background;
            ctx.fillRect(0, 0, width, height);
          }
          const scale = Math.min(width / img.width, height / img.height);
          const w = img.width * scale;
          const h = img.height * scale;
          ctx.drawImage(img, (width - w) / 2, (height - h) / 2, w, h);
          if (hardEdges) {
            // 門檻 160 跟產生 GIF 時用的一樣，邊緣看起來才會一致
            const pixels = ctx.getImageData(0, 0, width, height);
            for (let i = 3; i < pixels.data.length; i += 4) pixels.data[i] = pixels.data[i] < 160 ? 0 : 255;
            ctx.putImageData(pixels, 0, 0);
          }
          return still;
        }),
      );
      setFailed(false);
    })().catch(() => {
      if (!cancelled) setFailed(true);
    });
    return () => {
      cancelled = true;
    };
  }, [frames, background, hardEdges]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || stills.length === 0) return;
    canvas.width = stills[0].width;
    canvas.height = stills[0].height;

    let shown = -1;
    let last = performance.now();
    let request = 0;
    const tick = (now: number) => {
      position.current = (position.current + Math.max(0, now - last) / 1000 / interval) % stills.length;
      last = now;
      const index = Math.floor(position.current);
      if (index !== shown) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(stills[index], 0, 0);
        if (counterRef.current) counterRef.current.textContent = `${index + 1} / ${stills.length}`;
        shown = index;
      }
      request = requestAnimationFrame(tick);
    };
    request = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(request);
  }, [stills, interval]);

  return (
    <div ref={boxRef} className="relative">
      <canvas ref={canvasRef} className="mx-auto h-auto max-w-full" aria-label="動畫預覽" />
      <span
        ref={counterRef}
        className="absolute left-2 top-2 rounded-full bg-black/60 px-2 py-0.5 text-xs tabular-nums text-white empty:hidden"
      />
      {failed && <p className="p-6 text-center text-sm text-destructive">有圖片讀不出來，請刪掉再試一次。</p>}
    </div>
  );
}
