
export interface ImageTransform {
  scale: number;
  translateX: number;
  translateY: number;
  flipX: boolean;
  flipY: boolean;
  rotate: number; // Free rotation in degrees (0-360)
}

export interface ImageFile {
  id: string;
  file: File;
  preview: string;
  width: number;
  height: number;
  aspectRatio: number;
  transform: ImageTransform;
}

export interface CollageSettings {
  columns: number;
  rows: number;
  gap: number;
  padding: number;
  backgroundColor: string;
  itemAspectRatio: number; // Width / Height ratio for each cell
  quality: number;
  borderRadius: number;
  borderWidth: number;
  borderColor: string;
  // 'preset' = cell ratio drives the canvas (original behaviour)
  // 'custom' = canvas size drives the cells (drag handles / manual W x H)
  sizeMode: 'preset' | 'custom';
  canvasWidth: number;
  canvasHeight: number;
}

export const MIN_CANVAS = 200;
export const MAX_CANVAS = 4000;

export interface GridDimensions {
  cols: number;
  rows: number;
  cellWidth: number;
  cellHeight: number;
  totalWidth: number;
  totalHeight: number;
}
