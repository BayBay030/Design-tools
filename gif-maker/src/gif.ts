/**
 * 把 GIF 每一格都改成「換下一張前先清空畫面」，透明的地方才不會透出上一張。
 * gif.js 0.2.0 沒有這個設定，只好在檔案做好之後直接改標記。
 */
export async function clearBetweenFrames(gif: Blob): Promise<Blob> {
  const bytes = new Uint8Array(await gif.arrayBuffer());
  const colorTable = (packed: number) => (packed & 0x80 ? 3 << ((packed & 7) + 1) : 0);
  let p = 13 + colorTable(bytes[10]); // 跳過檔頭和共用色表
  const skipData = () => {
    while (bytes[p]) p += bytes[p] + 1;
    p++;
  };

  while (p < bytes.length) {
    if (bytes[p] === 0x21) {
      // 0xf9 = 這一格的播放設定，第 2~4 個位元是「播完怎麼處理」，2 = 清空
      if (bytes[p + 1] === 0xf9) bytes[p + 3] = (bytes[p + 3] & ~0x1c) | (2 << 2);
      p += 2;
      skipData();
    } else if (bytes[p] === 0x2c) {
      p += 11 + colorTable(bytes[p + 9]);
      skipData();
    } else {
      break; // 0x3b = 檔案結尾
    }
  }
  return new Blob([bytes], { type: 'image/gif' });
}
