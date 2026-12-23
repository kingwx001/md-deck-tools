// 网格检测：从灰度图里定位卡组面板的格位。规则实现 = 投影找暗色分隔 + 等间距校正 + 空格剔除。
// GridDetector 接口收敛投影法实现（pipeline 的 projection 引擎）；模型检格框是另一条路
// （pipeline 的 yolo 引擎 → yolo-grid），同样产出 GridDetection，不走这个接口。
//
// 策略（对照 layout.ts 的标定结论 + 真实样本探针教训）：
//   1. 行投影（每行平均亮度）找「卡行亮带」——亮带之间是暗色分隔；
//   2. 行带之间的间隔里，恰好一个远大于其余的（> 2.5 × 中位数）是主/额外区的分界深色带；
//   3. 行带内用「亮行占比」剖面（该列有多少比例的行是亮的）找卡格亮段：真实样本里主区相邻卡
//      几乎相接，1–2px 的分隔缝在亮度均值里压不过阈值（整行连成一个 624px 亮段），
//      但分隔列几乎整列都暗（亮行占比 0.09–0.24，卡内暗纹列 ≥ 0.38），占比剖面分得开；
//   4. 亮段能给出 ≥2 格距的区直接用亮段当格（起点中位数 = 锚点、相邻起点差中位数 = 格距）；
//      亮段合并成整行的区（满编主区）用高通（减滑动均值）自相关估格距——分隔缝的暗谷虽浅，
//      其 52px 周期是剖面上唯一强峰（实测主区 t=52 独峰、额外区 t=63 基频、2× 谐波仅 89%）；
//   5. 区内未检出的列位（空槽/暗卡）按格距补出格位，用「亮度均值低且标准差低」判空。
// 任何一步对不上已知布局（列数、行数容量、区结构）都抛 GridDetectError，不产出错误结果。

import {
  EMPTY_CELL_STD_MAX,
  isIdentifiableCellSize,
  type LayoutId,
  type PixelRect,
  type ZoneId,
} from "./layout.ts";

/** 检测输入：0–255 灰度（浏览器侧用本文件的 rgbaToGray709 从 ImageData 得到，与标定用的 sharp grayscale 数值等价） */
export type GrayImage = { gray: Float64Array; width: number; height: number };

// ---- 感知灰度（检测专用）----
//
// 网格检测的全部阈值（亮像素 90、亮行占比 0.35、空槽均值 60 等）都是 1.2/1.3 在 sharp `.grayscale()`
// 的输出上标定的；libvips 的灰度不是裸加权，而是「sRGB 线性化 → Rec.709 线性亮度 → 重新 gamma 编码」，
// 裸 709 / Rec.601 直权都与它差到几十个灰阶级（探针 2026-12-21 实测：601 与裸 709 在真样本上都触发
// irregular-columns，等价式最大差 ≤1）。浏览器端必须复现同一公式，检测才能复现标定行为。
// 注意与 phash 的 rgbaToGray（Rec.601 直权，索引哈希基准）是两套灰度、各司其职，不要混用。

const SRGB_TO_LINEAR_CUT = 0.04045;
const LINEAR_TO_SRGB_CUT = 0.0031308;

function srgbToLinear(c: number): number {
  return c <= SRGB_TO_LINEAR_CUT ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function linearToSrgb(c: number): number {
  return c <= LINEAR_TO_SRGB_CUT ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

/** RGBA 像素转感知灰度（与 sharp grayscale 等价，四舍五入到 0–255 整数，忽略 alpha） */
export function rgbaToGray709(rgba: ArrayLike<number>, width: number, height: number): Float64Array {
  if (width < 1 || height < 1 || !Number.isInteger(width) || !Number.isInteger(height)) {
    throw new RangeError(`尺寸 ${width}×${height} 非法`);
  }
  if (rgba.length < width * height * 4) {
    throw new RangeError(`像素数据长度 ${rgba.length} 不足 ${width}×${height} 的 RGBA 所需`);
  }
  const gray = new Float64Array(width * height);
  for (let i = 0; i < gray.length; i += 1) {
    const offset = i * 4;
    const linear =
      0.2126 * srgbToLinear(rgba[offset] / 255) +
      0.7152 * srgbToLinear(rgba[offset + 1] / 255) +
      0.0722 * srgbToLinear(rgba[offset + 2] / 255);
    gray[i] = Math.round(linearToSrgb(linear) * 255);
  }
  return gray;
}

/** 检出的格位（含空槽标记；空槽也要输出，供网格叠加预览画完整网格） */
export type DetectedCell = {
  zone: ZoneId;
  row: number;
  column: number;
  rect: PixelRect;
  empty: boolean;
};

export type ZoneDetection = {
  zone: ZoneId;
  /** 该区的列数（等间距校正后） */
  columns: number;
  /** 该区占用的行数 */
  rowCount: number;
  /** 非空格数 */
  filled: number;
};

export type GridDetection = {
  layoutId: LayoutId;
  zones: { main: ZoneDetection; extra: ZoneDetection };
  /** 全部格位（含空槽），按主区在前、行优先排序 */
  cells: DetectedCell[];
  /** 非空格位 */
  filledCells: DetectedCell[];
};

export type GridErrorReason =
  | "no-row-bands"
  | "no-zone-separator"
  | "multiple-zone-separators"
  | "empty-band"
  | "cells-too-small"
  | "irregular-columns"
  | "over-capacity"
  | "unknown-layout";

export class GridDetectError extends Error {
  reason: GridErrorReason;

  constructor(reason: GridErrorReason, message: string) {
    super(message);
    this.name = "GridDetectError";
    this.reason = reason;
  }
}

export interface GridDetector {
  /** 对截图灰度做网格检测；无法按已知布局分割时抛 GridDetectError（同步，只看灰度图） */
  detect(image: GrayImage): GridDetection;
}

/** 卡行亮带 */
type Band = { top: number; bottom: number };
/** 一次投影里的连续超阈值区段 */
type Run = { start: number; end: number };

const MIN_BAND_HEIGHT = 24;
const MIN_CELL_WIDTH = 20;
const IDENTIFIABLE_CELL_MIN = 24;
/** 区分「行间分隔」与「主/额外区分界深色带」：间隔超过中位间隔的该倍数视为分界 */
const ZONE_GAP_RATIO = 2.5;
/** 空槽的亮度均值上限（标定：空槽均值 16–41，有卡格因卡框亮度更高） */
const EMPTY_CELL_MEAN_MAX = 60;
/** 「亮像素」判定：卡框与亮卡图远高于该值，暗缝/空槽/底色低于该值（真实样本标定） */
const BRIGHT_PIXEL_MIN = 90;
/** 列的亮行占比超过该值才进亮段：分隔列 ≤ 0.24、卡内暗纹列 ≥ 0.38，取中间 */
const SPAN_FRAC_MIN = 0.35;
/** 亮段合并成整行时用自相关估格距的搜索范围（已知布局格距 40–70px，下限略留余量） */
const AUTOCORR_T_MIN = 26;
const AUTOCORR_T_MAX = 120;
/** 高通滤波窗口：需小于最小格距（26px）才能保住分隔缝的细尺度暗谷 */
const AUTOCORR_SMOOTH_WINDOW = 25;
/** 亮段合并成整行（相邻卡相接）时的缝宽兜底：实测分隔缝 1–2px */
const MERGED_CELL_GAP = 2;

export function createProjectionGridDetector(): GridDetector {
  return { detect };
}

function detect(image: GrayImage): GridDetection {
  const bands = filterNonCardBands(findRowBands(image));
  if (bands.length < 2) {
    throw new GridDetectError("no-row-bands", `只找到 ${bands.length} 条卡行亮带，不足以构成卡组面板`);
  }

  const zoneSplit = splitZones(bands);

  const cells: DetectedCell[] = [];
  const zoneDetections: Partial<Record<ZoneId, ZoneDetection>> = {};

  for (const zone of ["main", "extra"] as const) {
    const zoneBands = zone === "main" ? zoneSplit.mainBands : zoneSplit.extraBands;
    if (zoneBands.length === 0) {
      throw new GridDetectError("empty-band", `${zone === "main" ? "主牌组区" : "额外牌组区"}没有检出任何卡行`);
    }
    const bandSpans = zoneBands.map((band) =>
      findRuns(brightFracProfile(image, band), SPAN_FRAC_MIN, MIN_CELL_WIDTH),
    );
    const grid = calibrateZoneGrid(image, zoneBands, bandSpans);

    let zoneColumns = 0;
    let zoneFilled = 0;
    bandSpans.forEach((spans, bandIndex) => {
      const band = zoneBands[bandIndex];
      const maxColumn = placeBandColumns(spans, grid);
      zoneColumns = Math.max(zoneColumns, maxColumn + 1);
      for (let column = 0; column <= maxColumn; column += 1) {
        const rect = {
          x: Math.round(grid.anchor + column * grid.pitch),
          y: band.top,
          width: Math.round(grid.cellWidth),
          height: band.bottom - band.top,
        };
        const stats = cellStats(image, rect);
        const empty = stats.std <= EMPTY_CELL_STD_MAX && stats.mean <= EMPTY_CELL_MEAN_MAX;
        if (!empty) zoneFilled += 1;
        cells.push({ zone, row: bandIndex, column, rect, empty });
      }
    });
    zoneDetections[zone] = { zone, columns: zoneColumns, rowCount: zoneBands.length, filled: zoneFilled };
  }

  const main = zoneDetections.main as ZoneDetection;
  const extra = zoneDetections.extra as ZoneDetection;

  const layoutId = matchLayout(main, extra, bands.length);
  assertCellsIdentifiable(cells);

  return {
    layoutId,
    zones: { main, extra },
    cells,
    filledCells: cells.filter((cell) => !cell.empty),
  };
}

/** 行投影找亮带：卡行亮、分隔与面板底暗 */
function findRowBands(image: GrayImage): Band[] {
  const profile = projectRows(image);
  const threshold = contrastThreshold(profile);
  const runs = findRuns(profile, threshold, MIN_BAND_HEIGHT);
  return runs.map((run) => ({ top: run.start, bottom: run.end }));
}

/** 剔除非卡行亮带（真实样本教训）：牌组名、「主牌组 60 / 额外牌组 15」标签、区分界标题里的
 * 亮色文字都会连成 38–46px 的窄亮带（卡行带 78–82px），且区分界带整体不暗（被文字撑高），
 * 不能只靠暗色间隔区分界。按「高度 ≥ 0.7 × 中位带宽」保留卡行带。 */
function filterNonCardBands(bands: Band[]): Band[] {
  if (bands.length === 0) return bands;
  const medianHeight = percentile(
    bands.map((band) => band.bottom - band.top),
    0.5,
  );
  return bands.filter((band) => band.bottom - band.top >= medianHeight * 0.7);
}

/** 行带之间的间隔分类：恰好一个远大于其余的是主/额外分界。
 * 两条判据取「或」：倍数判据（> 2.5 × 常规间隔）在行带少、常规间隔没有参照时失效
 * （如只有 [10, 154] 两个间隔，中位数会被大间隔拉高），改用带宽判据（> 0.45 × 卡行高）兜底——
 * 标定样本里区分界 47px、行间分隔 9–13px、卡行高 78px，两条判据都成立。 */
function splitZones(bands: Band[]): { mainBands: Band[]; extraBands: Band[] } {
  const gaps: number[] = [];
  for (let i = 0; i < bands.length - 1; i += 1) {
    gaps.push(bands[i + 1].top - bands[i].bottom);
  }
  const medianGap = percentile(gaps, 0.5);
  const medianBandHeight = percentile(
    bands.map((band) => band.bottom - band.top),
    0.5,
  );
  const isZoneGap = (gap: number): boolean =>
    gap > medianGap * ZONE_GAP_RATIO || gap > medianBandHeight * 0.45;
  const bigIndexes = gaps.map((gap, i) => (isZoneGap(gap) ? i : -1)).filter((i) => i >= 0);
  if (bigIndexes.length === 0) {
    throw new GridDetectError("no-zone-separator", "行带之间没有找到主/额外区的分界深色带");
  }
  if (bigIndexes.length > 1) {
    throw new GridDetectError("multiple-zone-separators", `找到 ${bigIndexes.length} 条疑似区分界深色带`);
  }
  const split = bigIndexes[0] + 1;
  return { mainBands: bands.slice(0, split), extraBands: bands.slice(split) };
}

/** 区级网格标定：锚点（首格左缘）+ 格距 + 格宽。
 * 优先用亮段标定（亮段即卡格）；亮段合并成整行（满编主区相邻卡相接）时格距退到高通自相关。 */
function calibrateZoneGrid(image: GrayImage, zoneBands: Band[], bandSpans: Run[][]): { anchor: number; pitch: number; cellWidth: number } {
  const anchor = zoneAnchor(bandSpans);
  const widths = bandSpans.flat().map((span) => span.end - span.start);
  const medianSpanWidth = percentile(widths, 0.5);
  const diffs: number[] = [];
  for (const spans of bandSpans) {
    for (let i = 1; i < spans.length; i += 1) {
      const diff = spans[i].start - spans[i - 1].start;
      // 大于 1.5 × 中位段宽的间隔是缺格/区尾，不是格距
      if (diff > 0 && diff <= medianSpanWidth * 1.5) diffs.push(diff);
    }
  }
  if (diffs.length >= 2) {
    const medianDiff = percentile(diffs, 0.5);
    const tolerance = Math.max(2, medianDiff * 0.15);
    const consistent = diffs.filter((diff) => Math.abs(diff - medianDiff) <= tolerance).length;
    if (consistent >= diffs.length * 0.6) {
      const singleSpans = widths.filter((width) => width < medianDiff * 1.5);
      const cellWidth = singleSpans.length >= 2
        ? percentile(singleSpans, 0.5)
        : medianDiff - MERGED_CELL_GAP;
      return { anchor, pitch: medianDiff, cellWidth };
    }
  }
  const pitch = autocorrPitch(image, zoneBands);
  const singleSpans = widths.filter((width) => width < pitch * 1.5);
  const cellWidth = singleSpans.length >= 2 ? percentile(singleSpans, 0.5) : pitch - MERGED_CELL_GAP;
  return { anchor, pitch, cellWidth };
}

/** 高通（减滑动均值）后的自相关估格距：亮段合并成整行时（真实样本主区相邻卡几乎相接，
 * 1–2px 分隔缝在亮度均值里压不过阈值），分隔缝的浅暗谷仍有严格的周期性，是剖面上唯一强峰。
 * 实测：主区 t=52 独峰、额外区 t=63 基频（2× 谐波 126 仅 89% 强度）。 */
function autocorrPitch(image: GrayImage, zoneBands: Band[]): number {
  const profiles = zoneBands.map((band) => highPass(brightFracProfile(image, band), AUTOCORR_SMOOTH_WINDOW));
  const scores = new Map<number, number>();
  let bestT = -1;
  let bestScore = -Infinity;
  for (let t = AUTOCORR_T_MIN; t <= AUTOCORR_T_MAX; t += 1) {
    let sum = 0;
    let count = 0;
    for (const g of profiles) {
      for (let x = 0; x + t < image.width; x += 1) {
        sum += g[x] * g[x + t];
        count += 1;
      }
    }
    const score = count > 0 ? sum / count : 0;
    scores.set(t, score);
    if (score > bestScore) {
      bestScore = score;
      bestT = t;
    }
  }
  if (bestT < 0 || bestScore <= 0) {
    throw new GridDetectError("irregular-columns", "区内没有能确定格距的行");
  }
  // 基频校正：argmax 可能落在 2× 谐波上（基频超出搜索范围时），半周期处也是强峰就取半周期
  while (bestT / 2 >= AUTOCORR_T_MIN && (scores.get(Math.floor(bestT / 2)) ?? 0) >= bestScore * 0.9) {
    bestT = Math.floor(bestT / 2);
  }
  return bestT;
}

/** 区级锚点：各行带首亮段起点的中位数（卡组面板从左向右填，每行首格都贴面板左缘） */
function zoneAnchor(bandSpans: Run[][]): number {
  const starts: number[] = [];
  for (const spans of bandSpans) {
    if (spans.length > 0) starts.push(spans[0].start);
  }
  if (starts.length === 0) {
    throw new GridDetectError("irregular-columns", "区内没有任何亮段能确定网格锚点");
  }
  return percentile(starts, 0.5);
}

/** 把一行亮段吸附到等间距列号；返回该行的最大列号（合并亮段按末端推出末列）。
 * 起点漂移超过 1/4 格距的亮段说明这不是同一张网格 → irregular-columns。 */
function placeBandColumns(spans: Run[], grid: { anchor: number; pitch: number; cellWidth: number }): number {
  const tolerance = Math.max(4, grid.pitch * 0.25);
  const minWidth = grid.cellWidth * 0.6;
  let maxColumn = -1;
  for (const span of spans) {
    if (span.end - span.start < minWidth) continue; // 碎亮段（卡内暗纹/缎带边缘）不参与
    const column = Math.round((span.start - grid.anchor) / grid.pitch);
    const expected = grid.anchor + column * grid.pitch;
    if (column < 0 || Math.abs(span.start - expected) > tolerance) {
      throw new GridDetectError("irregular-columns", `亮段起点 ${span.start} 偏离等间距网格（期望 ${expected}）`);
    }
    const endColumn = Math.round((span.end - grid.cellWidth - grid.anchor) / grid.pitch);
    maxColumn = Math.max(maxColumn, column, endColumn);
  }
  if (maxColumn < 0) {
    throw new GridDetectError("irregular-columns", "行带内没有任何能对上网格的亮段");
  }
  return maxColumn;
}

/** 列数/行数结构必须能对上一种已知布局，否则明确报未知布局 */
function matchLayout(main: ZoneDetection, extra: ZoneDetection, bandCount: number): LayoutId {
  const pair = `${main.columns}/${extra.columns}`;
  if (main.columns === 12 && extra.columns === 10) {
    // 卡组编辑：主 60 = 12 × 5、额外 15 → 最多 5 行 / 2 行
    if (main.rowCount > 5 || extra.rowCount > 2) {
      throw new GridDetectError("over-capacity", `卡组编辑布局行数超容量（主 ${main.rowCount} 行 / 额外 ${extra.rowCount} 行）`);
    }
    return "deck-edit";
  }
  if (main.columns === 10 && extra.columns === 10) {
    // 查看卡组：主 60 → 最多 6 行、额外 15 → 最多 2 行
    if (main.rowCount > 6 || extra.rowCount > 2) {
      throw new GridDetectError("over-capacity", `查看卡组布局行数超容量（主 ${main.rowCount} 行 / 额外 ${extra.rowCount} 行）`);
    }
    return "deck-view";
  }
  throw new GridDetectError("unknown-layout", `列数结构 ${pair}（${bandCount} 行带）不属于任何已标定布局`);
}

/** 全部格位必须达到可识别尺寸，否则视为分辨率过低 */
function assertCellsIdentifiable(cells: DetectedCell[]): void {
  const bad = cells.find((cell) => !isIdentifiableCellSize(cell.rect));
  if (bad) {
    throw new GridDetectError(
      "cells-too-small",
      `格位 ${bad.zone}[${bad.row},${bad.column}] 只有 ${bad.rect.width}×${bad.rect.height}px，低于可识别下限 ${IDENTIFIABLE_CELL_MIN}px`,
    );
  }
}

// ---- 投影与统计工具 ----

function projectRows(image: GrayImage): Float64Array {
  const { gray, width, height } = image;
  const profile = new Float64Array(height);
  for (let y = 0; y < height; y += 1) {
    let sum = 0;
    const row = y * width;
    for (let x = 0; x < width; x += 1) sum += gray[row + x];
    profile[y] = sum / width;
  }
  return profile;
}

/** 行带内每列「亮行占比」（该列有多少比例的行超过亮像素线）。
 * 真实样本教训：主区相邻卡几乎相接，1–2px 分隔缝的亮度均值压不过对比度阈值（整行连成一个
 * 624px 亮段），但分隔列几乎整列都暗——实测占比 0.09–0.24，卡内暗纹列 ≥ 0.38，分得开。 */
function brightFracProfile(image: GrayImage, band: Band): Float64Array {
  const { gray, width } = image;
  const profile = new Float64Array(width);
  const rows = band.bottom - band.top;
  for (let y = band.top; y < band.bottom; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (gray[row + x] > BRIGHT_PIXEL_MIN) profile[x] += 1;
    }
  }
  for (let x = 0; x < width; x += 1) profile[x] /= rows;
  return profile;
}

/** 减去 window 宽的（后向）滑动均值：去掉卡图亮度的大尺度起伏，保留分隔缝的细尺度暗谷，
 * 让自相关的周期峰不被低频内容淹没（不过高通时主区剖面自相关是平的，max 落在 t=20 的衰减上）。 */
function highPass(profile: Float64Array, window: number): Float64Array {
  const out = new Float64Array(profile.length);
  let sum = 0;
  for (let x = 0; x < profile.length; x += 1) {
    sum += profile[x];
    if (x >= window) sum -= profile[x - window];
    const count = Math.min(x + 1, window);
    out[x] = profile[x] - sum / count;
  }
  return out;
}

/** 对比度阈值：低分位（p5）为底色、p99.5 为亮峰，底色上方 12% 对比度处为分界。
 * 不能用中位数当底色——满编卡组里亮行/亮格占多数，中位数会落在卡上（实测合成图 68% 行是亮的，中位数 = 148）；
 * 也不能用亮暗双峰中点——卡行只占少数时（额外区第二行 5 张）p95 会落到底色上。 */
function contrastThreshold(profile: Float64Array): number {
  const background = percentile(profile, 0.05);
  const peak = percentile(profile, 0.995);
  return background + (peak - background) * 0.12;
}

function findRuns(profile: Float64Array, threshold: number, minLength: number): Run[] {
  const runs: Run[] = [];
  let start = -1;
  for (let i = 0; i < profile.length; i += 1) {
    if (profile[i] > threshold) {
      if (start < 0) start = i;
    } else if (start >= 0) {
      if (i - start >= minLength) runs.push({ start, end: i });
      start = -1;
    }
  }
  if (start >= 0 && profile.length - start >= minLength) {
    runs.push({ start, end: profile.length });
  }
  return runs;
}

function cellStats(image: GrayImage, rect: PixelRect): { mean: number; std: number } {
  const { gray, width, height } = image;
  const x0 = Math.max(0, rect.x);
  const y0 = Math.max(0, rect.y);
  const x1 = Math.min(width, rect.x + rect.width);
  const y1 = Math.min(height, rect.y + rect.height);
  let sum = 0;
  let sumSq = 0;
  let count = 0;
  for (let y = y0; y < y1; y += 1) {
    const row = y * width;
    for (let x = x0; x < x1; x += 1) {
      const v = gray[row + x];
      sum += v;
      sumSq += v * v;
      count += 1;
    }
  }
  if (count === 0) return { mean: 0, std: 0 };
  const mean = sum / count;
  const variance = Math.max(0, sumSq / count - mean * mean);
  return { mean, std: Math.sqrt(variance) };
}

function percentile(values: number[] | Float64Array, q: number): number {
  if (values.length === 0) return 0;
  const sorted = Array.from(values).sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))));
  return sorted[index];
}
