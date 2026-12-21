import assert from "node:assert/strict";
import { test } from "node:test";

import { DECK_EDIT_LAYOUT, zoneSlots } from "./layout.ts";
import { createProjectionGridDetector, GridDetectError, type GrayImage } from "./grid.ts";

const BG = 18;
const detector = createProjectionGridDetector();

/** 底色 + 确定性噪声（伪随机但可复现） */
function blankImage(width: number, height: number): GrayImage {
  const gray = new Float64Array(width * height);
  for (let i = 0; i < gray.length; i += 1) {
    gray[i] = BG + (((i * 31) % 7) - 3);
  }
  return { gray, width, height };
}

/** 画一张「卡」：亮色块 + 横向结构（模拟卡面亮度起伏，均值远高于底色） */
function drawCard(image: GrayImage, x: number, y: number, width: number, height: number): void {
  for (let yy = y; yy < y + height; yy += 1) {
    for (let xx = x; xx < x + width; xx += 1) {
      image.gray[yy * image.width + xx] = 185 + ((xx * 13 + yy * 7) % 20);
    }
  }
}

type FillRule = (row: number, column: number) => boolean;

/** 按 layout.ts 的标定几何画一张「卡组编辑」合成截图 */
function deckEditImage(fillMain: FillRule = () => true, fillExtra: FillRule = () => true): GrayImage {
  const image = blankImage(719, 802);
  for (const slot of zoneSlots(DECK_EDIT_LAYOUT.zones.main)) {
    if (fillMain(slot.row, slot.column)) drawCard(image, slot.rect.x, slot.rect.y, slot.rect.width, slot.rect.height);
  }
  for (const slot of zoneSlots(DECK_EDIT_LAYOUT.zones.extra)) {
    if (fillExtra(slot.row, slot.column)) drawCard(image, slot.rect.x, slot.rect.y, slot.rect.width, slot.rect.height);
  }
  return image;
}

test("完整网格：卡组编辑合成图 → 主 12 列 60 张 + 额外 10 列 15 张", () => {
  const result = detector.detect(deckEditImage());
  assert.equal(result.layoutId, "deck-edit");
  assert.deepEqual(
    { columns: result.zones.main.columns, rows: result.zones.main.rowCount, filled: result.zones.main.filled },
    { columns: 12, rows: 5, filled: 60 },
  );
  assert.deepEqual(
    { columns: result.zones.extra.columns, rows: result.zones.extra.rowCount, filled: result.zones.extra.filled },
    { columns: 10, rows: 2, filled: 15 },
  );
  assert.equal(result.cells.length, 75);
  assert.equal(result.filledCells.length, 75);
  assert.ok(result.cells.every((cell) => !cell.empty));
  // 区归属：主区行带全部在额外区之上
  const maxMainY = Math.max(...result.cells.filter((c) => c.zone === "main").map((c) => c.rect.y));
  const minExtraY = Math.min(...result.cells.filter((c) => c.zone === "extra").map((c) => c.rect.y));
  assert.ok(minExtraY > maxMainY);
  // 格位在图像内且为整数
  for (const cell of result.cells) {
    assert.ok(Number.isInteger(cell.rect.x) && Number.isInteger(cell.rect.width));
    assert.ok(cell.rect.x >= 0 && cell.rect.x + cell.rect.width <= 719);
    assert.ok(cell.rect.y >= 0 && cell.rect.y + cell.rect.height <= 802);
  }
});

test("缺格：末行 9 张 + 中排挖一格 → 空槽被剔除并补出空格位", () => {
  const image = deckEditImage((row, column) => {
    if (row === 4) return column <= 8; // 末行 9 张
    if (row === 1 && column === 5) return false; // 中排挖洞
    return true;
  });
  const result = detector.detect(image);
  assert.equal(result.layoutId, "deck-edit");
  // 主区：56 张实卡；格位 12+12+12+12+9 = 57（挖掉的格按空槽补位）
  assert.equal(result.zones.main.filled, 56);
  assert.equal(result.cells.filter((cell) => cell.zone === "main").length, 57);
  const hole = result.cells.find((cell) => cell.zone === "main" && cell.row === 1 && cell.column === 5);
  assert.ok(hole, "中排挖洞处应补出格位");
  assert.ok(hole.empty);
  // 空槽不计入非空格
  assert.equal(result.filledCells.filter((cell) => cell.zone === "main").length, 56);
  // 额外区不受影响
  assert.equal(result.zones.extra.filled, 15);
});

test("查看卡组布局：10 列 + 10 列 → deck-view", () => {
  const image = blankImage(719, 700);
  // 主区 2 行 × 10 列，额外区 1 行 × 10 列，中间留大间隔
  for (const top of [100, 188, 420] as const) {
    for (let column = 0; column < 10; column += 1) {
      drawCard(image, 60 + column * 63, top, 53, 78);
    }
  }
  const result = detector.detect(image);
  assert.equal(result.layoutId, "deck-view");
  assert.equal(result.zones.main.columns, 10);
  assert.equal(result.zones.extra.columns, 10);
  assert.equal(result.zones.main.filled, 20);
  assert.equal(result.zones.extra.filled, 10);
});

test("未知布局：主区 13 列 → GridDetectError(unknown-layout)", () => {
  const image = blankImage(719, 500);
  for (const top of [100, 188]) {
    for (let column = 0; column < 13; column += 1) drawCard(image, 60 + column * 40, top, 36, 78);
  }
  for (let column = 0; column < 10; column += 1) drawCard(image, 60 + column * 63, 400, 53, 78);
  assert.throws(() => detector.detect(image), (error: unknown) => error instanceof GridDetectError && error.reason === "unknown-layout");
});

test("纯底色噪声图 → GridDetectError（找不到卡行）", () => {
  assert.throws(() => detector.detect(blankImage(719, 802)), (error: unknown) => error instanceof GridDetectError);
});

test("无区分界（四行等间隔）→ GridDetectError(no-zone-separator)", () => {
  const image = blankImage(719, 600);
  for (const top of [100, 188, 276, 364]) {
    for (let column = 0; column < 12; column += 1) drawCard(image, 60 + column * 52, top, 48, 78);
  }
  assert.throws(() => detector.detect(image), (error: unknown) => error instanceof GridDetectError && error.reason === "no-zone-separator");
});

test("格起点漂移一格距的一半以上 → GridDetectError(irregular-columns)", () => {
  const image = deckEditImage();
  // 把主区第 0 行第 3 格整体右移 30px（约 0.6 格距）
  const slot = zoneSlots(DECK_EDIT_LAYOUT.zones.main).find((s) => s.row === 0 && s.column === 3);
  assert.ok(slot);
  // 先擦掉原格再右移重画
  for (let yy = slot.rect.y; yy < slot.rect.y + slot.rect.height; yy += 1) {
    for (let xx = slot.rect.x; xx < slot.rect.x + slot.rect.width; xx += 1) {
      image.gray[yy * image.width + xx] = BG;
    }
  }
  drawCard(image, slot.rect.x + 30, slot.rect.y, slot.rect.width, slot.rect.height);
  assert.throws(() => detector.detect(image), (error: unknown) => error instanceof GridDetectError && error.reason === "irregular-columns");
});

test("格尺寸低于可识别下限 → GridDetectError(cells-too-small)", () => {
  const image = blankImage(400, 400);
  // 12 列 × 2 行主区 + 10 列 × 2 行额外区，格仅 21px 宽（≥20 能成格，<24 不可识别）
  for (const [top, rows] of [
    [60, 2],
    [300, 2],
  ] as const) {
    const columns = top === 60 ? 12 : 10;
    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        drawCard(image, 40 + column * 25, top + row * 40, 21, 30);
      }
    }
  }
  assert.throws(() => detector.detect(image), (error: unknown) => error instanceof GridDetectError && error.reason === "cells-too-small");
});
