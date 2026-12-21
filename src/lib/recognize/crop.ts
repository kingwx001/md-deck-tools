// 从格像素裁出插图区（标准 / 灵摆两套比例），输出紧凑 RGBA——phash 的输入格式。
// 比例集中在 artwork.ts：参考图与截图必须用同一组裁剪，比例一改就换 PHASH_ALGORITHM、重建索引。
// pixels 是格内像素（宽 = cell.width、每像素 4 字节），cell 用 {x:0, y:0} 即可——与 overlay/cleanCell 同一约定。

import { ARTWORK_CROPS, cropRgba, type CardKind } from "../image/artwork.ts";
import type { PixelRect } from "./layout.ts";

export function cropArtwork(
  kind: CardKind,
  cell: PixelRect,
  pixels: Uint8ClampedArray | Uint8Array,
): { data: Uint8ClampedArray; width: number; height: number } {
  return cropRgba(pixels, cell.width, cell.height, ARTWORK_CROPS[kind]);
}
