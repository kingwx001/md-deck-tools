// 从格像素裁出插图查询区（标准卡 = MD 格查询窗 Q；灵摆卡沿用旧比例窗），输出紧凑 RGBA——phash 的输入格式。
// Q 窗标定见 layout.ts QUERY_WINDOW；灵摆卡暂无 MD 实拍样本，沿用 REFERENCE_ARTWORK_CROPS 旧值。
// pixels 是格内像素（宽 = cell.width、每像素 4 字节），cell 用 {x:0, y:0} 即可——与 overlay/cleanCell 同一约定。

import { REFERENCE_ARTWORK_CROPS, cropRgba, cropRgbaPixels, type CardKind } from "../image/artwork.ts";
import { cellQueryRect, type PixelRect, type ZoneId } from "./layout.ts";

export function cropArtwork(
  zone: ZoneId,
  kind: CardKind,
  cell: PixelRect,
  pixels: Uint8ClampedArray | Uint8Array,
): { data: Uint8ClampedArray; width: number; height: number } {
  if (kind === "pendulum") {
    return cropRgba(pixels, cell.width, cell.height, REFERENCE_ARTWORK_CROPS.pendulum);
  }
  return cropRgbaPixels(pixels, cell.width, cell.height, cellQueryRect(zone, cell));
}
