// yolo-grid 测试：聚行、区切分（按已标定几何）、GridDetection 结构、零检出错误
import assert from "node:assert/strict";
import { test } from "node:test";
import { clusterRows, gridFromYoloBoxes, splitZones } from "./yolo-grid.ts";
import type { YoloBox } from "./yolo-head.ts";

function box(x: number, y: number, width = 50, height = 78, confidence = 0.9): YoloBox {
  return { x, y, width, height, confidence };
}

// 与 DECK_EDIT_LAYOUT 同一组几何（主 12 列 pitch 51.8/87.5 格 50.3×78；额外 10 列 pitch 63.3/90 格 53.4×77）
function mainCell(row: number, column: number): YoloBox {
  return box(71.7 + column * 51.8, 106 + row * 87.5, 50.3, 78);
}
function extraCell(row: number, column: number): YoloBox {
  return box(70.5 + column * 63.3, 581 + row * 90, 53.4, 77);
}
/** 前 count 张卡按行优先填格（与合成数据的填卡规则一致） */
function deck(mainCount: number, extraCount: number): YoloBox[] {
  const boxes: YoloBox[] = [];
  for (let i = 0; i < mainCount; i += 1) boxes.push(mainCell(Math.floor(i / 12), i % 12));
  for (let i = 0; i < extraCount; i += 1) boxes.push(extraCell(Math.floor(i / 10), i % 10));
  return boxes;
}
function shuffled<T>(items: T[], seed: number): T[] {
  let state = seed >>> 0;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  };
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

test("clusterRows 按 y 中心聚行，行内按 x 排序", () => {
  const rows = clusterRows([
    box(120, 102), // 行0 第2
    box(71, 100), // 行0 第1
    box(71, 187), // 行1
    box(71, 105), // 行0 内（y 差 5 < 39 容差）
  ]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].boxes.length, 3);
  assert.deepEqual(rows[0].boxes.map((b) => b.x), [71, 71, 120]);
  assert.equal(rows[1].boxes.length, 1);
  assert.equal(rows[1].boxes[0].y, 187);
  assert.deepEqual(clusterRows([]), []);
});

test("splitZones 满编 5 行主区 + 额外区：隔带 124.5 = 1.42× 行距，仍要切得开", () => {
  const split = splitZones(clusterRows(deck(60, 15)));
  assert.equal(split.main.length, 5);
  assert.equal(split.extra.length, 2);
  assert.equal(split.gapIndex, 4);
});

test("splitZones 主区行数不足时隔带更宽，照常切分；单行主区 + 单行额外区也切", () => {
  const twoRows = splitZones(clusterRows(deck(24, 3)));
  assert.equal(twoRows.main.length, 2);
  assert.equal(twoRows.extra.length, 1);
  assert.equal(twoRows.gapIndex, 1);

  const oneRow = splitZones(clusterRows(deck(8, 2)));
  assert.equal(oneRow.main.length, 1);
  assert.equal(oneRow.extra.length, 1);
});

test("splitZones 没有额外区（或额外区全空）时全部归主区", () => {
  for (const count of [1, 12, 13, 48, 60]) {
    const split = splitZones(clusterRows(deck(count, 0)));
    assert.equal(split.main.length, Math.ceil(count / 12), `主区 ${count} 张`);
    assert.equal(split.extra.length, 0, `主区 ${count} 张`);
    assert.equal(split.gapIndex, null);
  }
  assert.deepEqual(splitZones(clusterRows([])), { main: [], extra: [], gapIndex: null });
});

test("splitZones 区内行距本来就更宽的布局（1.5× 框高）不会被逐行误切", () => {
  const wide: YoloBox[] = [];
  for (let row = 0; row < 4; row += 1) {
    for (let column = 0; column < 10; column += 1) {
      wide.push(box(70 + column * 64, 106 + row * 117, 52, 78));
    }
  }
  const split = splitZones(clusterRows(wide));
  assert.equal(split.main.length, 4);
  assert.equal(split.extra.length, 0);
  assert.equal(split.gapIndex, null);
});

test("gridFromYoloBoxes 满编卡组：75 格、区统计正确、主区在前行优先、输入顺序无关", () => {
  const ordered = gridFromYoloBoxes(deck(60, 15));
  assert.equal(ordered.layoutId, "yolo");
  assert.deepEqual(ordered.zones.main, { zone: "main", columns: 12, rowCount: 5, filled: 60 });
  assert.deepEqual(ordered.zones.extra, { zone: "extra", columns: 10, rowCount: 2, filled: 15 });
  assert.equal(ordered.cells.length, 75);
  assert.equal(ordered.filledCells.length, 75);
  assert.ok(ordered.cells.every((cell) => !cell.empty));
  // 前 60 格主区行优先，后 15 格额外区行优先
  assert.ok(ordered.cells.slice(0, 60).every((cell, i) => cell.zone === "main" && cell.row === Math.floor(i / 12) && cell.column === i % 12));
  assert.ok(ordered.cells.slice(60).every((cell, i) => cell.zone === "extra" && cell.row === Math.floor(i / 10) && cell.column === i % 10));
  // 矩形取整后仍是已标定的格位（Math.round 把 .5 向上取）
  assert.deepEqual(ordered.cells[0].rect, { x: 72, y: 106, width: 50, height: 78 });
  assert.deepEqual(ordered.cells[60].rect, { x: 71, y: 581, width: 53, height: 77 });

  const shuffledResult = gridFromYoloBoxes(shuffled(deck(60, 15), 7));
  assert.deepEqual(shuffledResult, ordered);
});

test("gridFromYoloBoxes 未满编：最后一行按实际格数计列数", () => {
  const detection = gridFromYoloBoxes(deck(37, 3));
  assert.deepEqual(detection.zones.main, { zone: "main", columns: 12, rowCount: 4, filled: 37 });
  assert.deepEqual(detection.zones.extra, { zone: "extra", columns: 3, rowCount: 1, filled: 3 });
  assert.equal(detection.cells.length, 40);
});

test("gridFromYoloBoxes 零检出与全零尺寸抛 no-row-bands", () => {
  assert.throws(() => gridFromYoloBoxes([]), /no-row-bands|未检出/);
  assert.throws(() => gridFromYoloBoxes([box(1, 1, 0, 0)]), /未检出/);
  assert.throws(() => gridFromYoloBoxes([box(1, 1, 1, 1)]), /未检出/);
});

test("gridFromYoloBoxes 过滤零尺寸框但保留正常框", () => {
  const detection = gridFromYoloBoxes([mainCell(0, 0), box(1, 1, 0, 0), box(1, 1, 1, 1)]);
  assert.equal(detection.cells.length, 1);
});
