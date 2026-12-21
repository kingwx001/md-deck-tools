import assert from "node:assert/strict";
import { test } from "node:test";

import { createProjectionGridDetector } from "./grid.ts";
import { loadSampleImage } from "./sample.ts";

const detector = createProjectionGridDetector();

test("真实样本：卡组编辑布局 → 主区 12 列 60 张 + 额外区 10 列 15 张", async () => {
  const image = await loadSampleImage();
  assert.equal(image.width, 719, "样本尺寸漂移：宽");
  assert.equal(image.height, 802, "样本尺寸漂移：高");

  const result = detector.detect(image);
  assert.equal(result.layoutId, "deck-edit");
  assert.deepEqual(
    {
      columns: result.zones.main.columns,
      rows: result.zones.main.rowCount,
      filled: result.zones.main.filled,
    },
    { columns: 12, rows: 5, filled: 60 },
    `主区检出不符：${JSON.stringify(result.zones.main)}`,
  );
  assert.deepEqual(
    {
      columns: result.zones.extra.columns,
      rows: result.zones.extra.rowCount,
      filled: result.zones.extra.filled,
    },
    { columns: 10, rows: 2, filled: 15 },
    `额外区检出不符：${JSON.stringify(result.zones.extra)}`,
  );
  assert.equal(result.filledCells.length, 75);
  // 面板标着「主牌组 60 / 额外牌组 15」：格数必须与张数相等（一格一张复制体的直接验证）
  assert.equal(result.zones.main.filled, 60);
  assert.equal(result.zones.extra.filled, 15);
});

test("真实样本：格位贴合标定几何", async () => {
  const image = await loadSampleImage();
  const result = detector.detect(image);
  // 主区首格 ≈ (72, 106) 50×78；额外区首格 ≈ (71, 581) 53×77（标定值 ±2px）
  const mainFirst = result.cells.find((cell) => cell.zone === "main" && cell.row === 0 && cell.column === 0);
  const extraFirst = result.cells.find((cell) => cell.zone === "extra" && cell.row === 0 && cell.column === 0);
  assert.ok(mainFirst, "主区首格缺失");
  assert.ok(extraFirst, "额外区首格缺失");
  assert.ok(Math.abs(mainFirst.rect.x - 72) <= 2, `主区首格 x=${mainFirst.rect.x}`);
  assert.ok(Math.abs(mainFirst.rect.y - 106) <= 2, `主区首格 y=${mainFirst.rect.y}`);
  // 高度容差 ±5：行带按亮度投影取边界，卡框/缎带的亮度让行带（104–186 = 82px）比卡体（106–184 = 78px）上下各外扩 ~2px
  assert.ok(Math.abs(mainFirst.rect.width - 50) <= 2 && Math.abs(mainFirst.rect.height - 78) <= 5);
  assert.ok(Math.abs(extraFirst.rect.x - 71) <= 2, `额外区首格 x=${extraFirst.rect.x}`);
  assert.ok(Math.abs(extraFirst.rect.y - 581) <= 2, `额外区首格 y=${extraFirst.rect.y}`);
  // 额外区第二行只有 5 张（容量 15 = 10 + 5）
  const extraRow2 = result.cells.filter((cell) => cell.zone === "extra" && cell.row === 1);
  assert.equal(extraRow2.filter((cell) => !cell.empty).length, 5);
  assert.ok(extraRow2.every((cell) => cell.column <= 4), "额外区第二行格位应落在前 5 列");
});
