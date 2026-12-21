// 已知干扰遮蔽：检出格左上角的红色持有数角标并填平，检出右上金色稀有度缎带则填平，
// 额外区名条恒遮蔽，输出干净的格像素供插图裁剪与哈希。纯函数、不依赖 DOM。
//
// 份数不在这里：同名卡份数 = 匹配到同一张卡的格数（一格一张复制体），角标只是
// 「未入卡组的拥有份数」提示，与卡组内容无关，识别时必须剔除。
//
// 2026-12-21 用样本标定（定义 A：r≥120 且红主导 ≥40 的像素占比，见 overlay.test.ts 头注）：
//   带角标格 ≥ 30.0%、无角标格 ≤ 8.5%——阈值取中间 0.15，两侧各留 6 个百分点以上余量。
//   遮蔽填色取接近面板底色的中性深灰：哈希里该区域变成恒定块，比残留红/白字扰动小得多。
//
// 缎带最初是恒遮蔽，2026-12-21 真样本 2×2 对照发现无缎带卡的卡图被涂灰矩形推远
// （10/75 格被涂花，如 raw 8→12），改为与角标同款检出门控（金色定义 B 见 overlay.test.ts 头注）：
//   带缎带格 ≥ 29.7%、无缎带格恰 0.0%——阈值同样取 0.15，两侧余量 ~15 个百分点。

import { cellOverlayRect, type PixelRect, type ZoneId } from "./layout.ts";

/** 红色像素的亮度下限（0–255）：角标是亮红，深底与暗红卡纹不算 */
const BADGE_RED_MIN = 120;

/** 红色像素的主导下限：r 要比 g、b 的最大值高出这么多（金缎带 r−g 仅 ~37，不算红） */
const BADGE_RED_DOMINANCE = 40;

/** 角标检出阈值：角标区红色像素占比达到该值才判定有角标（标定：有角标 ≥30%，无 ≤8.5%） */
export const BADGE_RED_FRAC_MIN = 0.15;

/** 缎带金色的亮度下限（0–255）：UR 缎带 ≈ (212,175,55)，r、g 都显著高于 b */
const RIBBON_GOLD_MIN_R = 150;
const RIBBON_GOLD_MIN_G = 120;
/** 缎带金色的通道主导下限：r−b ≥ 60 且 g−b ≥ 40 */
const RIBBON_GOLD_MIN_RB = 60;
const RIBBON_GOLD_MIN_GB = 40;

/** 缎带检出阈值：缎带区金色像素占比达到该值才判定有缎带（标定：有缎带 ≥29.7%，无 =0.0%） */
export const RIBBON_GOLD_FRAC_MIN = 0.15;

/** 遮蔽填色：接近面板底色的中性深灰（填平角标、遮蔽缎带与名条） */
export const OVERLAY_FILL_RGB: readonly [number, number, number] = [36, 36, 36];

/** 一个像素是不是角标的红色（RGBA 前三个通道） */
export function isBadgeRed(r: number, g: number, b: number): boolean {
  return r >= BADGE_RED_MIN && r - Math.max(g, b) >= BADGE_RED_DOMINANCE;
}

/** 一个像素是不是稀有度缎带的金色（RGBA 前三个通道） */
export function isRibbonGold(r: number, g: number, b: number): boolean {
  return r >= RIBBON_GOLD_MIN_R && g >= RIBBON_GOLD_MIN_G && r - b >= RIBBON_GOLD_MIN_RB && g - b >= RIBBON_GOLD_MIN_GB;
}

function fractionMatching(
  pixels: ArrayLike<number>,
  cell: PixelRect,
  rect: PixelRect,
  matches: (r: number, g: number, b: number) => boolean,
): number {
  let matched = 0;
  let total = 0;
  for (let y = rect.y; y < rect.y + rect.height; y += 1) {
    for (let x = rect.x; x < rect.x + rect.width; x += 1) {
      const offset = (y * cell.width + x) * 4;
      total += 1;
      if (matches(pixels[offset], pixels[offset + 1], pixels[offset + 2])) matched += 1;
    }
  }
  return total === 0 ? 0 : matched / total;
}

/** 格左上角是否有红色持有数角标。
 * pixels 是格内像素（宽 = cell.width、每像素 4 字节），cell 用 {x:0, y:0} 即可。 */
export function badgeDetected(zone: ZoneId, cell: PixelRect, pixels: ArrayLike<number>): boolean {
  const rect = cellOverlayRect(zone, cell, "badge");
  if (!rect) return false;
  return fractionMatching(pixels, cell, rect, isBadgeRed) >= BADGE_RED_FRAC_MIN;
}

/** 格右上角是否有金色稀有度缎带（无缎带卡的卡图不该被涂花，缎带同样按检出才遮蔽） */
export function ribbonDetected(zone: ZoneId, cell: PixelRect, pixels: ArrayLike<number>): boolean {
  const rect = cellOverlayRect(zone, cell, "ribbon");
  if (!rect) return false;
  return fractionMatching(pixels, cell, rect, isRibbonGold) >= RIBBON_GOLD_FRAC_MIN;
}

function fillRect(pixels: Uint8ClampedArray, cell: PixelRect, rect: PixelRect): void {
  for (let y = rect.y; y < rect.y + rect.height; y += 1) {
    for (let x = rect.x; x < rect.x + rect.width; x += 1) {
      const offset = (y * cell.width + x) * 4;
      pixels[offset] = OVERLAY_FILL_RGB[0];
      pixels[offset + 1] = OVERLAY_FILL_RGB[1];
      pixels[offset + 2] = OVERLAY_FILL_RGB[2];
      pixels[offset + 3] = 255;
    }
  }
}

/** 遮蔽后的格像素：检出角标则填平角标区，检出缎带则填平缎带区，额外区名条恒遮蔽。不修改输入。
 * hasFills 标记是否动过任何像素——遮蔽块与参考图的原画区不匹配，匹配侧需要拿原始像素做备选变体。 */
export function cleanCell(zone: ZoneId, cell: PixelRect, pixels: ArrayLike<number>): {
  data: Uint8ClampedArray;
  badgeDetected: boolean;
  hasFills: boolean;
} {
  const data = Uint8ClampedArray.from(pixels);
  let hasFills = false;
  const detected = badgeDetected(zone, cell, pixels);
  if (detected) {
    const badge = cellOverlayRect(zone, cell, "badge");
    if (badge) {
      fillRect(data, cell, badge);
      hasFills = true;
    }
  }
  const ribbon = cellOverlayRect(zone, cell, "ribbon");
  if (ribbon && ribbonDetected(zone, cell, pixels)) {
    fillRect(data, cell, ribbon);
    hasFills = true;
  }
  const label = cellOverlayRect(zone, cell, "nameLabel");
  if (label) {
    fillRect(data, cell, label);
    hasFills = true;
  }
  return { data, badgeDetected: detected, hasFills };
}
