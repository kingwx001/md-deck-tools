// 识别管道：Blob → 解码（长边 ≤1600）→ 灰度 → 网格分格 → 逐格（干扰遮蔽 + 插图裁剪 + pHash 匹配）→ RecognizedDeck。
//
// 浏览器 API（createImageBitmap / OffscreenCanvas）只出现在默认解码器里；Node 测试经 options.decode
// 注入「ImageData 形状」的纯数据桩，检测器与索引同样可注入（与 catalog/load.ts 的注入式 fetch 同一思路）。
// 逐格之间 setTimeout(0) 让出主线程，onProgress 驱动 3.2 的逐格进度条。
//
// 溢出保护按面板容量（主 60 / 额外 15，一格一张复制体）而不是卡组校验的主 40–45 规则——
// 校验规则管「这副卡组能不能用」，截图里真实存在 60 张主区的合法截图（样本就是）。
// 两种已知布局最多 75 格，非空格 > 100 只可能是检测失败：独立于检测器的自带防护再拦一道。
//
// 格框检测有两个引擎（engine）：projection = 投影法，纯本地、零上传，缺省；
// yolo = 上传截图到本站 /api/recognize/yolo 由模型检格框，浏览器只做聚行分区（yolo-grid）。
// 两个引擎产出同构的 GridDetection，之后的容量校验、逐格遮蔽与 pHash 匹配完全共用。

import {
  createProjectionGridDetector,
  GridDetectError,
  rgbaToGray709,
  type GridDetection,
  type GridDetector,
  type GridErrorReason,
} from "./grid.ts";
import type { LayoutId, PixelRect, ZoneId } from "./layout.ts";
import { loadMatchIndex, matchCell, promoteClearWinner, type MatchIndex, type MatchResult } from "./match.ts";
import { applySameCardVote } from "./vote.ts";
import { cleanCell } from "./overlay.ts";
import { fetchYoloBoxes, type YoloClientResult } from "./yolo-client.ts";
import { gridFromYoloBoxes } from "./yolo-grid.ts";

/** 解码产物：RGBA 像素，形状与 ImageData 一致（测试桩按这个形状造数据） */
export type DecodedImage = { data: Uint8ClampedArray; width: number; height: number };

export type DecodeImage = (blob: Blob) => Promise<DecodedImage>;

/** 格框检测引擎：projection = 投影法（缺省，纯本地）；yolo = 服务端模型（截图会上传） */
export type RecognizeEngine = "projection" | "yolo";

/** yolo 引擎的检框数据源：缺省 fetchYoloBoxes；Node 测试注入桩，不碰网络 */
export type YoloBoxSource = (blob: Blob) => Promise<YoloClientResult>;

/** 面板容量上限（Master Duel：主 60、额外 15） */
const ZONE_CAPACITY: Record<ZoneId, number> = { main: 60, extra: 15 };
/** 非空格总数上限：两种已知布局最多 60 + 15 = 75 格，>100 只可能是检测失败 */
const MAX_FILLED_CELLS = 100;
/** 解码缩放的长边上限 */
const DECODE_MAX_EDGE = 1600;

export type RecognizeFailure =
  /** 网格检测失败原因原样透传（unknown-layout / cells-too-small / ...） */
  | GridErrorReason
  | "decode-failed"
  | "too-many-cells"
  | "zone-count-invalid"
  /** yolo 引擎：检框服务不可达、报错或响应不合法（可回退投影法） */
  | "yolo-unavailable";

export class RecognizeError extends Error {
  reason: RecognizeFailure;

  constructor(reason: RecognizeFailure, message: string) {
    super(message);
    this.name = "RecognizeError";
    this.reason = reason;
  }
}

/** 一个非空格的识别产物（格位矩形 + 角标检出 + 匹配分档） */
export type RecognizedCell = {
  zone: ZoneId;
  row: number;
  column: number;
  rect: PixelRect;
  badgeDetected: boolean;
  result: MatchResult;
};

/** 网格叠加预览用：检出的格位（含空槽）——空槽也输出，预览画完整网格（与 grid.ts 的检测输出一致） */
export type RecognizedSlot = {
  zone: ZoneId;
  row: number;
  column: number;
  rect: PixelRect;
  empty: boolean;
};

/** 聚合的一条：卡号 + 确认档份数，按首次出现的格位顺序（行优先） */
export type RecognizedCount = { cardId: number; count: number };

export type RecognizedDeck = {
  layoutId: LayoutId;
  /** 解码后（缩放）的像素尺寸 */
  width: number;
  height: number;
  /** 非空格的识别产物，按主区在前、行优先排序（与检测输出一致） */
  cells: RecognizedCell[];
  /** 全部检出的格位（含空槽），供 3.2 的网格叠加预览画完整网格 */
  slots: RecognizedSlot[];
  /** 确认档按区聚合同卡份数；候选 / 未识别留在 cells 里等 3.3 确认表处理 */
  counts: { main: RecognizedCount[]; extra: RecognizedCount[] };
  /** 各区确认档张数（合计份数） */
  totals: { main: number; extra: number };
};

export type RecognizeOptions = {
  blob: Blob;
  /** 格框检测引擎，缺省 projection */
  engine?: RecognizeEngine;
  /** 缺省 loadMatchIndex()；测试传 compileIndex 产物或其 Promise */
  index?: MatchIndex | Promise<MatchIndex>;
  /** 缺省 createImageBitmap + OffscreenCanvas 路径；Node 测试注入桩 */
  decode?: DecodeImage;
  /** projection 引擎的网格检测器，缺省投影网格检测器 */
  detector?: GridDetector;
  /** yolo 引擎的检框数据源，缺省 fetchYoloBoxes；Node 测试注入桩 */
  yolo?: YoloBoxSource;
  /** 每处理完一个非空格回调一次：(done, total)，done 从 1 起单调递增 */
  onProgress?: (done: number, total: number) => void;
};

/** 浏览器默认解码：createImageBitmap 解出位图，长边超 1600 就等比缩到 1600，再取 ImageData */
async function decodeWithCreateImageBitmap(blob: Blob): Promise<DecodedImage> {
  const bitmap = await createImageBitmap(blob);
  try {
    const scale = Math.min(1, DECODE_MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d");
    if (!context) throw new Error("OffscreenCanvas 的 2d 上下文不可用");
    context.drawImage(bitmap, 0, 0, width, height);
    return context.getImageData(0, 0, width, height);
  } finally {
    bitmap.close();
  }
}

/** 让出主线程：浏览器 setTimeout(0) 会让事件循环消化输入与渲染，Node 测试里等效微任务间隔 */
function yieldToMain(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/** 从整图 RGBA 里切出一个格位的紧凑像素（逐行复制，行内连续） */
function sliceCellRows(rgba: Uint8ClampedArray, fullWidth: number, rect: PixelRect): Uint8ClampedArray {
  const rowBytes = rect.width * 4;
  const pixels = new Uint8ClampedArray(rect.width * rect.height * 4);
  for (let y = 0; y < rect.height; y += 1) {
    const from = ((rect.y + y) * fullWidth + rect.x) * 4;
    pixels.set(rgba.subarray(from, from + rowBytes), y * rowBytes);
  }
  return pixels;
}

function causeText(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

/**
 * yolo 引擎：上传原截图拿检出框，换算到解码图坐标系（解码可能按长边缩过）后聚行分区。
 * 框坐标以服务端看到的原图像素为准，这里按宽高各自的缩放比映射。
 */
async function detectWithYolo(blob: Blob, image: DecodedImage, source: YoloBoxSource): Promise<GridDetection> {
  let result: YoloClientResult;
  try {
    result = await source(blob);
  } catch (cause) {
    throw new RecognizeError("yolo-unavailable", `YOLO 格框检测服务调用失败：${causeText(cause)}`);
  }
  if (!result.ok || !Number.isFinite(result.width) || !Number.isFinite(result.height) || result.width < 1 || result.height < 1) {
    throw new RecognizeError("yolo-unavailable", "YOLO 格框检测服务不可用");
  }
  const scaleX = image.width / result.width;
  const scaleY = image.height / result.height;
  return gridFromYoloBoxes(
    result.boxes.map((box) => ({
      ...box,
      x: box.x * scaleX,
      y: box.y * scaleY,
      width: box.width * scaleX,
      height: box.height * scaleY,
    })),
  );
}

/** 确认档按区聚合同卡份数（首次出现顺序）；候选 / 未识别不进 counts */
function aggregateConfirmed(cells: RecognizedCell[]): Pick<RecognizedDeck, "counts" | "totals"> {
  const buckets: Record<ZoneId, Map<number, number>> = { main: new Map(), extra: new Map() };
  const totals: { main: number; extra: number } = { main: 0, extra: 0 };
  for (const cell of cells) {
    if (cell.result.tier !== "confirmed") continue;
    totals[cell.zone] += 1;
    const bucket = buckets[cell.zone];
    bucket.set(cell.result.cardId, (bucket.get(cell.result.cardId) ?? 0) + 1);
  }
  const toCounts = (bucket: Map<number, number>): RecognizedCount[] =>
    [...bucket.entries()].map(([cardId, count]) => ({ cardId, count }));
  return {
    counts: { main: toCounts(buckets.main), extra: toCounts(buckets.extra) },
    totals,
  };
}

export async function recognizeDeck(options: RecognizeOptions): Promise<RecognizedDeck> {
  let image: DecodedImage;
  try {
    image = await (options.decode ?? decodeWithCreateImageBitmap)(options.blob);
  } catch (cause) {
    throw new RecognizeError("decode-failed", `图片解码失败：${causeText(cause)}`);
  }

  // 检测用感知灰度（rgbaToGray709，与标定基准 sharp grayscale 等价）；phash 内部另用 Rec.601，两套不混
  let detection: GridDetection;
  try {
    detection =
      (options.engine ?? "projection") === "yolo"
        ? await detectWithYolo(options.blob, image, options.yolo ?? fetchYoloBoxes)
        : (options.detector ?? createProjectionGridDetector()).detect({
            gray: rgbaToGray709(image.data, image.width, image.height),
            width: image.width,
            height: image.height,
          });
  } catch (cause) {
    if (cause instanceof GridDetectError) throw new RecognizeError(cause.reason, cause.message);
    throw cause;
  }

  const filled = detection.filledCells;
  if (filled.length > MAX_FILLED_CELLS) {
    throw new RecognizeError(
      "too-many-cells",
      `非空格 ${filled.length} 超过上限 ${MAX_FILLED_CELLS}，不像卡组面板截图`,
    );
  }
  const overflow: ZoneId[] = (["main", "extra"] as const).filter(
    (zone) => detection.zones[zone].filled > ZONE_CAPACITY[zone],
  );
  if (overflow.length > 0) {
    throw new RecognizeError(
      "zone-count-invalid",
      overflow
        .map((zone) => `${zone === "main" ? "主牌组区" : "额外牌组区"} ${detection.zones[zone].filled} 张超过上限 ${ZONE_CAPACITY[zone]}`)
        .join("；"),
    );
  }

  const index = await (options.index ?? loadMatchIndex());

  const total = filled.length;
  let done = 0;
  const cells: RecognizedCell[] = [];
  for (const cell of filled) {
    const pixels = sliceCellRows(image.data, image.width, cell.rect);
    const cleaned = cleanCell(cell.zone, { x: 0, y: 0, width: cell.rect.width, height: cell.rect.height }, pixels);
    // 遮蔽块与参考图原画互为噪声：动过像素就带上原始像素做备选变体，匹配取两路最小距离
    const result = matchCell(
      index,
      cell.zone,
      cleaned.data,
      cell.rect.width,
      cell.rect.height,
      cleaned.hasFills ? pixels : undefined,
    );
    cells.push({
      zone: cell.zone,
      row: cell.row,
      column: cell.column,
      rect: cell.rect,
      badgeDetected: cleaned.badgeDetected,
      result,
    });
    done += 1;
    options.onProgress?.(done, total);
    if (done < total) await yieldToMain();
  }
  // 显著领先升级：镜碎等工艺卡面的真身常落在候选带且显著领先（match.ts 标定注释），先升级再投票——
  // 升级出的确认档反过来给同卡投票当票源
  for (const cell of cells) cell.result = promoteClearWinner(cell.result);
  // 卡组级后处理：候选格里出现本卡组其他格已确认的卡时直接确认（减少手选）
  applySameCardVote(cells);

  return {
    layoutId: detection.layoutId,
    width: image.width,
    height: image.height,
    cells,
    slots: detection.cells.map((slot) => ({
      zone: slot.zone,
      row: slot.row,
      column: slot.column,
      rect: slot.rect,
      empty: slot.empty,
    })),
    ...aggregateConfirmed(cells),
  };
}

/**
 * 带失败回退的识别入口（识别页用）：yolo 引擎在检框阶段失败（服务不可用、零检出、格数非法……）
 * 时自动改用投影法重试一次，fallback 标注实际生效的引擎（null = 没回退）。
 * 解码失败与引擎无关，不回退；投影法自己的失败原样抛出。
 */
export async function recognizeDeckWithFallback(
  options: RecognizeOptions & { engine: RecognizeEngine },
): Promise<{ deck: RecognizedDeck; fallback: "projection" | null }> {
  try {
    return { deck: await recognizeDeck(options), fallback: null };
  } catch (error) {
    if (options.engine !== "yolo" || !(error instanceof RecognizeError) || error.reason === "decode-failed") {
      throw error;
    }
    return { deck: await recognizeDeck({ ...options, engine: "projection" }), fallback: "projection" };
  }
}
