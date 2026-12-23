// 把服务端返回的 YOLO 检出框还原成 GridDetection（浏览器侧纯函数）。
//
// YOLO 只给「卡格矩形」，不给布局：这里按 y 中心聚成行、行内按 x 排序，
// 在最大行间空隙处切主/额外区（MD 面板两区之间的隔带明显宽于区内行距），
// 产出与投影检测器同构的 GridDetection（cells 全部 filled、无空槽）。
// 之后的容量校验（主 ≤60 / 额外 ≤15 / 非空格 ≤100）复用 pipeline 的既有防护。
import { GridDetectError, type DetectedCell, type GridDetection, type ZoneDetection } from "./grid.ts";
import type { ZoneId } from "./layout.ts";
import type { YoloBox } from "./yolo-head.ts";

/** 两框中心 y 差在该系数 × 中位框高 以内视为同一行 */
const ROW_GROUP_TOLERANCE = 0.5;
/** 行间空隙超过该系数 × 中位框高 视为主/额外区分隔带。
 *  按已标定布局实算：区内行距 ≈ 1.12–1.17× 框高（主 87.5/78、额外 90/77），
 *  两区之间 ≈ 1.6× 框高（主区末行中心 495 → 额外区首行中心 619.5，124.5/78）——
 *  满编 5 行主区时隔带只有 1.42× 行距，所以基准必须用框高而不是行距。 */
const ZONE_GAP_FACTOR = 1.3;
/** 有 ≥2 个区内行距样本时还要求空隙超过该系数 × 中位行距（防行距本来就宽的布局被逐行误切） */
const ZONE_GAP_PITCH_FACTOR = 1.2;

type Row = {
  centerY: number;
  /** 行内框（按 x 升序） */
  boxes: YoloBox[];
};

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** 按 y 中心聚行：先按 y 排序，y 差超过容差的开启新行 */
export function clusterRows(boxes: YoloBox[]): Row[] {
  if (boxes.length === 0) return [];
  const sorted = [...boxes].sort((a, b) => a.y + a.height / 2 - (b.y + b.height / 2));
  const heights = sorted.map((b) => b.height).filter((h) => h > 0);
  const tolerance = Math.max(1, median(heights) * ROW_GROUP_TOLERANCE);
  const rows: Row[] = [];
  for (const box of sorted) {
    const cy = box.y + box.height / 2;
    const last = rows[rows.length - 1];
    if (last !== undefined && Math.abs(cy - last.centerY) <= tolerance) {
      last.boxes.push(box);
      // 行中心用累计均值，避免单行内漂移
      last.centerY = last.boxes.reduce((sum, b) => sum + b.y + b.height / 2, 0) / last.boxes.length;
    } else {
      rows.push({ centerY: cy, boxes: [box] });
    }
  }
  for (const row of rows) {
    row.boxes.sort((a, b) => a.x - b.x);
  }
  return rows;
}

/**
 * 在行间最大空隙处切分主/额外区；找不到明显分隔则全部归主区（截图可能不含额外区）。
 * 空隙以中位框高为基准判断（见 ZONE_GAP_FACTOR），只有一行或两行时同样成立；
 * 区内行距样本够多时再交叉校验一次，避免把普通的行间距当成隔带。
 */
export function splitZones(rows: Row[]): { main: Row[]; extra: Row[]; gapIndex: number | null } {
  if (rows.length < 2) return { main: rows, extra: [], gapIndex: null };
  const gaps: number[] = [];
  for (let i = 1; i < rows.length; i += 1) {
    gaps.push(rows[i].centerY - rows[i - 1].centerY);
  }
  let maxGap = Number.NEGATIVE_INFINITY;
  let gapIndex = 0;
  for (let i = 0; i < gaps.length; i += 1) {
    if (gaps[i] > maxGap) {
      maxGap = gaps[i];
      gapIndex = i;
    }
  }
  const boxHeight = median(rows.flatMap((row) => row.boxes.map((box) => box.height)).filter((h) => h > 0));
  if (boxHeight <= 0 || maxGap < boxHeight * ZONE_GAP_FACTOR) {
    return { main: rows, extra: [], gapIndex: null };
  }
  const inZonePitches = gaps.filter((_, i) => i !== gapIndex);
  if (inZonePitches.length >= 2 && maxGap < median(inZonePitches) * ZONE_GAP_PITCH_FACTOR) {
    return { main: rows, extra: [], gapIndex: null };
  }
  return { main: rows.slice(0, gapIndex + 1), extra: rows.slice(gapIndex + 1), gapIndex };
}

function zoneDetection(rows: Row[], zone: ZoneId): ZoneDetection {
  const columns = Math.max(0, ...rows.map((row) => row.boxes.length));
  return { zone, columns, rowCount: rows.length, filled: rows.reduce((sum, row) => sum + row.boxes.length, 0) };
}

function zoneCells(rows: Row[], zone: ZoneId): DetectedCell[] {
  const cells: DetectedCell[] = [];
  for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
    for (let column = 0; column < rows[rowIndex].boxes.length; column += 1) {
      const box = rows[rowIndex].boxes[column];
      cells.push({
        zone,
        row: rowIndex,
        column,
        rect: {
          x: Math.round(box.x),
          y: Math.round(box.y),
          width: Math.round(box.width),
          height: Math.round(box.height),
        },
        empty: false,
      });
    }
  }
  return cells;
}

/**
 * 检出框 → GridDetection（layoutId 固定 "yolo"，表示模型检测、布局无关）。
 * 零检出抛 no-row-bands（与投影检测器同一错误词汇，UI 文案零新增）。
 */
export function gridFromYoloBoxes(boxes: YoloBox[]): GridDetection {
  const valid = boxes.filter((box) => box.width >= 2 && box.height >= 2);
  if (valid.length === 0) {
    throw new GridDetectError("no-row-bands", "YOLO 未检出任何卡格");
  }
  const rows = clusterRows(valid);
  const { main, extra } = splitZones(rows);
  const cells = [...zoneCells(main, "main"), ...zoneCells(extra, "extra")];
  if (cells.length !== valid.length) {
    throw new GridDetectError("no-row-bands", `YOLO 检出框聚行后丢失（${valid.length} → ${cells.length}）`);
  }
  return {
    layoutId: "yolo",
    zones: { main: zoneDetection(main, "main"), extra: zoneDetection(extra, "extra") },
    cells,
    filledCells: cells,
  };
}
