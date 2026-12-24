// 卡面插图区域的裁剪参数与 pHash 参考索引的类型。纯函数、不依赖 DOM：
// Node 构建脚本与将来的浏览器端截图识别 import 同一份——参考图与截图必须用同一组比例，比例一改就换算法版本。
//
// 2026-12-21 在 YGOPRODeck cards_small（268×391）上量得的插图框：
//   标准卡  x 33–236、y 40–288
//   灵摆卡  x 38–231、y 40–245（两侧被刻度尺挤窄，下方多一段灵摆效果文本）
// 实际取值比插图框每边再往里收约 4 像素，避免把框线算进哈希：
//   标准卡  x 37–232、y 44–284
//   灵摆卡  x 42–227、y 44–241
//
// 2026-12-24 用 MD 实拍截图（719×802，格 50×78）重新标定：MD 卡格是游戏自绘构图，
// 与 cards_small 整卡缩放完全不同——名条/等级星/属性图标都嵌在格内，原画只占中部矩形。
// 因此参考图裁剪 R 与截图查询窗 Q 分离（Q 见 layout.ts），不再强求同一组比例：
//   R 标准卡  x 37–232、y 88–278（插图框内沿，避开上方名条与等级星区）
//   Q 见 layout.ts QUERY_WINDOW（按格宽缩放；灵摆卡暂无 MD 实拍样本，两侧沿用旧值）

/** 标准卡与灵摆卡 */
export type CardKind = "standard" | "pendulum";

/** 插图区域占整张卡面的比例（相对宽、高），right / bottom 是不含的右、下边界 */
export type CropRect = { left: number; top: number; right: number; bottom: number };

/** 算法与裁剪参数的版本标识；裁剪比例或算法变了就换名字，旧索引随之作废 */
export const PHASH_ALGORITHM = "dct64-mdart1";

/** 参考图裁剪 R：cards_small 整卡上的插图区比例（截图侧查询窗 Q 在 layout.ts，两组分离） */
export const REFERENCE_ARTWORK_CROPS: Record<CardKind, CropRect> = {
  standard: { left: 37 / 268, top: 88 / 391, right: 232 / 268, bottom: 278 / 391 },
  pendulum: { left: 0.157, top: 0.113, right: 0.847, bottom: 0.616 },
};

/** 参考图：YGOPRODeck 的小图（与界面上的备用图源是同一个文件） */
export const REFERENCE_IMAGE = { source: "ygoprodeck-cards_small", width: 268, height: 391 } as const;

/** public/data/phash-index.json 的一条记录 */
export type PhashIndexEntry = {
  /** 卡号 */
  id: number;
  /** 变体卡图 id：数字 = YGOPRODeck 的 image id（MD 异画 / 出框，与 MDM konamiID 一致），
   *  字符串 = MDM 补充异画条目的 _id（imgserv 图源）；主图条目没有此字段，同一卡号可有多条变体条目 */
  art?: number | string;
  kind: CardKind;
  /** 16 位小写十六进制的 pHash */
  hash: string;
};

/** MDM 补充异画条目的 _id（用作 imgserv URL 的路径段）：只允许 URL 安全字符，防拼接出意外地址 */
export const MDM_ART_ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

/** public/data/phash-index.json */
export type PhashIndex = {
  algorithm: string;
  reference: { source: string; width: number; height: number };
  crops: Record<CardKind, CropRect>;
  /** 按（卡号, 变体）升序：主条目在前、数字变体按 image id 升序、字符串变体按字典序在后；
   *  取不到参考图的图不在其中 */
  entries: PhashIndexEntry[];
};

/** 变体 id 的确定性比较：主条目（无 art）最前，数字按数值升序，字符串按字典序，数字在字符串之前 */
export function compareArtValues(a: number | string | undefined, b: number | string | undefined): number {
  if (a === b) return 0;
  if (a === undefined) return -1;
  if (b === undefined) return 1;
  if (typeof a !== typeof b) return typeof a === "number" ? -1 : 1;
  return typeof a === "number" ? a - (b as number) : (a < (b as string) ? -1 : a > (b as string) ? 1 : 0);
}

/** YGOPRODeck 的类型串里带 "Pendulum" 的是灵摆卡 */
export function cardKindOfType(type: string): CardKind {
  return /\bPendulum\b/.test(type) ? "pendulum" : "standard";
}

/** 把比例换算成整像素的裁剪框（不含右、下边界），并限制在图像范围内；宽高至少为 1 */
export function cropRectPixels(
  width: number,
  height: number,
  rect: CropRect,
): { x: number; y: number; width: number; height: number } {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new RangeError(`图像尺寸 ${width}×${height} 非法`);
  }
  const x0 = clamp(Math.round(rect.left * width), 0, width - 1);
  const y0 = clamp(Math.round(rect.top * height), 0, height - 1);
  const x1 = clamp(Math.round(rect.right * width), x0 + 1, width);
  const y1 = clamp(Math.round(rect.bottom * height), y0 + 1, height);
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/** 从 RGBA 像素里裁出一块，返回紧凑排列的新数组 */
export function cropRgba(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  rect: CropRect,
): { data: Uint8ClampedArray; width: number; height: number } {
  const box = cropRectPixels(width, height, rect);
  if (rgba.length < width * height * 4) {
    throw new RangeError(`像素数据长度 ${rgba.length} 不足 ${width}×${height} 的 RGBA 所需`);
  }
  const data = new Uint8ClampedArray(box.width * box.height * 4);
  let offset = 0;
  for (let y = box.y; y < box.y + box.height; y += 1) {
    const start = (y * width + box.x) * 4;
    data.set(rgba.subarray(start, start + box.width * 4), offset);
    offset += box.width * 4;
  }
  return { data, width: box.width, height: box.height };
}

/** 从 RGBA 像素里按整像素矩形裁出一块（x/y 为左上角，右/下边界不含；越界钳制到图像内），返回紧凑排列的新数组 */
export function cropRgbaPixels(
  rgba: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  rect: { x: number; y: number; width: number; height: number },
): { data: Uint8ClampedArray; width: number; height: number } {
  if (!Number.isInteger(rect.width) || !Number.isInteger(rect.height) || rect.width < 1 || rect.height < 1) {
    throw new RangeError(`裁剪矩形 ${JSON.stringify(rect)} 非法`);
  }
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new RangeError(`图像尺寸 ${width}×${height} 非法`);
  }
  if (rgba.length < width * height * 4) {
    throw new RangeError(`像素数据长度 ${rgba.length} 不足 ${width}×${height} 的 RGBA 所需`);
  }
  const x0 = clamp(Math.round(rect.x), 0, width - 1);
  const y0 = clamp(Math.round(rect.y), 0, height - 1);
  const x1 = clamp(Math.round(rect.x + rect.width), x0 + 1, width);
  const y1 = clamp(Math.round(rect.y + rect.height), y0 + 1, height);
  const box = { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
  const data = new Uint8ClampedArray(box.width * box.height * 4);
  let offset = 0;
  for (let y = box.y; y < box.y + box.height; y += 1) {
    const start = (y * width + box.x) * 4;
    data.set(rgba.subarray(start, start + box.width * 4), offset);
    offset += box.width * 4;
  }
  return { data, width: box.width, height: box.height };
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
