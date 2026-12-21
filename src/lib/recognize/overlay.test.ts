// 已知干扰遮蔽的测试：红色角标判定、金色缎带判定、样本实格的检出/不检出、遮蔽后无残留。
// 角标样本标定（2026-12-21 探针，定义 A：r≥120 且 r−max(g,b)≥40 的像素占比）：
//   带角标格 ≥ 30.0%（主区 r0–r2 几乎全带 ①② 角标），无角标格 ≤ 8.5%——阈值取中间 0.15。
// 缎带样本标定（2026-12-21 探针，定义 B：r≥150 且 g≥120 且 r−b≥60 且 g−b≥40 的像素占比）：
//   带缎带格 ≥ 29.7%，无缎带格恰 0.0%——阈值同样取 0.15。缎带与角标同为检出才遮蔽：
//   无缎带卡被恒遮蔽涂花过卡图（真样本 2×2 对照：10/75 格被推远，如 raw 8→12）。

import assert from "node:assert/strict";
import { test } from "node:test";

import { phash, isPhash } from "../image/phash.ts";
import { cellOverlayRect, type PixelRect } from "./layout.ts";
import { createProjectionGridDetector } from "./grid.ts";
import { loadSampleImage, loadSampleRgba } from "./sample.ts";
import { OVERLAY_FILL_RGB, cleanCell, isBadgeRed, isRibbonGold } from "./overlay.ts";

test("红色判定：角标红算红，白字、金缎带、深底不算", () => {
  assert.equal(isBadgeRed(200, 60, 70), true, "角标红");
  assert.equal(isBadgeRed(120, 80, 79), true, "边界：红主导恰好 40");
  assert.equal(isBadgeRed(119, 80, 80), false, "亮度不足");
  assert.equal(isBadgeRed(150, 120, 119), false, "红主导 30 不足");
  assert.equal(isBadgeRed(255, 255, 255), false, "角标里的白色数字");
  assert.equal(isBadgeRed(212, 175, 55), false, "UR 金缎带");
  assert.equal(isBadgeRed(30, 30, 32), false, "深色底");
});

test("金色判定：缎带金算金，角标红、白字、深底不算", () => {
  assert.equal(isRibbonGold(212, 175, 55), true, "UR 缎带金");
  assert.equal(isRibbonGold(150, 160, 90), true, "边界：r−b 恰 60、g−b 恰 70");
  assert.equal(isRibbonGold(150, 120, 90), false, "g−b 恰 30 不足");
  assert.equal(isRibbonGold(149, 160, 89), false, "r 亮度不足");
  assert.equal(isRibbonGold(200, 60, 70), false, "角标红：g 不足");
  assert.equal(isRibbonGold(255, 255, 255), false, "白色：r−b、g−b 不足");
  assert.equal(isRibbonGold(30, 30, 32), false, "深色底");
});

// ---- 样本实格（检测器出格 → 裁出格内 RGBA） ----

type SampleCell = { rect: PixelRect; pixels: Uint8ClampedArray };

let cachedCells: Promise<Map<string, SampleCell>> | undefined;

function sampleCells(): Promise<Map<string, SampleCell>> {
  cachedCells ??= (async () => {
    const [gray, rgba] = await Promise.all([loadSampleImage(), loadSampleRgba()]);
    const map = new Map<string, SampleCell>();
    for (const cell of createProjectionGridDetector().detect(gray).cells) {
      if (cell.empty) continue;
      const pixels = new Uint8ClampedArray(cell.rect.width * cell.rect.height * 4);
      for (let y = 0; y < cell.rect.height; y += 1) {
        const from = ((cell.rect.y + y) * rgba.width + cell.rect.x) * 4;
        pixels.set(rgba.data.subarray(from, from + cell.rect.width * 4), y * cell.rect.width * 4);
      }
      map.set(`${cell.zone}:${cell.row}:${cell.column}`, {
        rect: { x: 0, y: 0, width: cell.rect.width, height: cell.rect.height },
        pixels,
      });
    }
    return map;
  })();
  return cachedCells;
}

async function sampleCell(zone: string, row: number, column: number): Promise<SampleCell> {
  const cell = (await sampleCells()).get(`${zone}:${row}:${column}`);
  assert.ok(cell, `样本格 ${zone} r${row}c${column} 缺失`);
  return cell;
}

function countRed(pixels: ArrayLike<number>, width: number, rect: PixelRect): number {
  let count = 0;
  for (let y = rect.y; y < rect.y + rect.height; y += 1) {
    for (let x = rect.x; x < rect.x + rect.width; x += 1) {
      const offset = (y * width + x) * 4;
      if (isBadgeRed(pixels[offset], pixels[offset + 1], pixels[offset + 2])) count += 1;
    }
  }
  return count;
}

function assertUniformFill(pixels: ArrayLike<number>, width: number, rect: PixelRect, what: string): void {
  for (let y = rect.y; y < rect.y + rect.height; y += 1) {
    for (let x = rect.x; x < rect.x + rect.width; x += 1) {
      const offset = (y * width + x) * 4;
      assert.deepEqual(
        [pixels[offset], pixels[offset + 1], pixels[offset + 2], pixels[offset + 3]],
        [...OVERLAY_FILL_RGB, 255],
        `${what} (${x},${y}) 未填平`,
      );
    }
  }
}

test("样本带角标格（主区 r0c0，红色占比 37%）：检出且遮蔽后无红色残留", async () => {
  const { rect, pixels } = await sampleCell("main", 0, 0);
  const cleaned = cleanCell("main", rect, pixels);
  assert.equal(cleaned.badgeDetected, true, "探针标定该格角标区红色占比 37%，应检出");

  const badge = cellOverlayRect("main", rect, "badge");
  assert.ok(badge, "主区应有角标区");
  const ribbon = cellOverlayRect("main", rect, "ribbon");
  assert.ok(ribbon, "主区应有缎带区");
  assert.equal(countRed(cleaned.data, rect.width, badge), 0, "角标区填平后不应残留红色");
  assert.equal(countRed(cleaned.data, rect.width, ribbon), 0, "缎带区遮蔽后不应残留红色");
  assertUniformFill(cleaned.data, rect.width, badge, "角标区");
  assertUniformFill(cleaned.data, rect.width, ribbon, "缎带区");
  // 干净像素可直接进 pHash（「供哈希」契约的冒烟验证）
  assert.ok(isPhash(phash(cleaned.data, rect.width, rect.height)), "清理后的像素应能算 pHash");
});

test("样本无角标格（r3c5 全无红 / r3c11 卡图带 8.5% 红）：不检出、角标区保持原样", async () => {
  for (const [row, column, note] of [
    [3, 5, "角标区无红"],
    [3, 11, "角标区有少量卡图红但低于阈值"],
  ] as const) {
    const { rect, pixels } = await sampleCell("main", row, column);
    const cleaned = cleanCell("main", rect, pixels);
    assert.equal(cleaned.badgeDetected, false, `r${row}c${column}：${note}，不应检出角标`);
    const badge = cellOverlayRect("main", rect, "badge");
    assert.ok(badge);
    // 未检出时不填平：角标区像素保持原样（保留卡图，不给哈希加噪声）
    for (let y = badge.y; y < badge.y + badge.height; y += 1) {
      // x 显式注解：deepEqual 的 asserts 签名会让推断循环引用（TS7022）
      for (let x: number = badge.x; x < badge.x + badge.width; x += 1) {
        const offset = (y * rect.width + x) * 4;
        assert.deepEqual(
          [cleaned.data[offset], cleaned.data[offset + 1], cleaned.data[offset + 2]],
          [pixels[offset], pixels[offset + 1], pixels[offset + 2]],
          `r${row}c${column} 角标区 (${x},${y}) 未检出时不应改动`,
        );
      }
    }
    // 缎带同角标：检出才遮蔽（两格缎带区金色 0.0%，不遮蔽、卡图原样保留）
    const ribbon = cellOverlayRect("main", rect, "ribbon");
    assert.ok(ribbon);
    for (let y = ribbon.y; y < ribbon.y + ribbon.height; y += 1) {
      // x 显式注解：deepEqual 的 asserts 签名会让推断循环引用（TS7022）
      for (let x: number = ribbon.x; x < ribbon.x + ribbon.width; x += 1) {
        const offset = (y * rect.width + x) * 4;
        assert.deepEqual(
          [cleaned.data[offset], cleaned.data[offset + 1], cleaned.data[offset + 2]],
          [pixels[offset], pixels[offset + 1], pixels[offset + 2]],
          `r${row}c${column} 缎带区 (${x},${y}) 未检出时不应改动`,
        );
      }
    }
  }
});

test("样本带缎带格（mainr3c8，金色占比 45.2%）：检出且缎带区填平", async () => {
  const { rect, pixels } = await sampleCell("main", 3, 8);
  const cleaned = cleanCell("main", rect, pixels);
  const ribbon = cellOverlayRect("main", rect, "ribbon");
  assert.ok(ribbon, "主区应有缎带区");
  assertUniformFill(cleaned.data, rect.width, ribbon, "缎带区");
});

test("样本额外区（r1c0）：名条恒遮蔽；主区没有名条区", async () => {
  const { rect, pixels } = await sampleCell("extra", 1, 0);
  const cleaned = cleanCell("extra", rect, pixels);
  assert.equal(cleaned.badgeDetected, false, "额外区 r1c0 角标区无红，不应检出");

  const label = cellOverlayRect("extra", rect, "nameLabel");
  assert.ok(label, "额外区应有名条区");
  assertUniformFill(cleaned.data, rect.width, label, "名条区");

  const badge = cellOverlayRect("extra", rect, "badge");
  assert.ok(badge);
  // 名条区与角标区在左上角重叠：名条恒遮蔽，重叠部分必然被填平，只检查名条/缎带之外的部分
  const ribbon = cellOverlayRect("extra", rect, "ribbon");
  assert.ok(ribbon);
  const masked = (x: number, y: number): boolean =>
    (x < label.x + label.width && y < label.y + label.height) ||
    (x >= ribbon.x && y < ribbon.y + ribbon.height);
  for (let y = badge.y; y < badge.y + badge.height; y += 1) {
    // x 显式注解：deepEqual 的 asserts 签名会让推断循环引用（TS7022）
    for (let x: number = badge.x; x < badge.x + badge.width; x += 1) {
      if (masked(x, y)) continue;
      const offset = (y * rect.width + x) * 4;
      assert.deepEqual(
        [cleaned.data[offset], cleaned.data[offset + 1], cleaned.data[offset + 2]],
        [pixels[offset], pixels[offset + 1], pixels[offset + 2]],
        `额外区角标区 (${x},${y}) 未检出且不在名条/缎带内，不应改动`,
      );
    }
  }
  assert.equal(cellOverlayRect("main", rect, "nameLabel"), null, "主区布局没有名条区");
});

// ---- 合成格 ----

const CELL_W = 50;
const CELL_H = 78;

function noiseCell(): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(CELL_W * CELL_H * 4);
  for (let i = 0; i < CELL_W * CELL_H; i += 1) {
    const value = 30 + ((i * 31) % 7);
    pixels[i * 4] = value;
    pixels[i * 4 + 1] = value;
    pixels[i * 4 + 2] = value;
    pixels[i * 4 + 3] = 255;
  }
  return pixels;
}

function drawDisc(pixels: Uint8ClampedArray, cx: number, cy: number, radius: number, rgb: readonly number[]): void {
  for (let y = cy - radius; y <= cy + radius; y += 1) {
    for (let x = cx - radius; x <= cx + radius; x += 1) {
      if ((x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2) {
        const offset = (y * CELL_W + x) * 4;
        pixels[offset] = rgb[0];
        pixels[offset + 1] = rgb[1];
        pixels[offset + 2] = rgb[2];
      }
    }
  }
}

test("合成格：红色圆盘检出并填平，整格无红色残留", () => {
  const rect: PixelRect = { x: 0, y: 0, width: CELL_W, height: CELL_H };
  const pixels = noiseCell();
  drawDisc(pixels, 10, 10, 7, [200, 60, 70]);

  const cleaned = cleanCell("main", rect, pixels);
  assert.equal(cleaned.badgeDetected, true, "圆盘完全落在角标区且占比过半，应检出");
  assert.equal(
    countRed(cleaned.data, CELL_W, { x: 0, y: 0, width: CELL_W, height: CELL_H }),
    0,
    "合成格无其他红色来源，填平后整格不应残留红色",
  );
});

test("合成格无角标无缎带：均不检出，整格像素原样", () => {
  const rect: PixelRect = { x: 0, y: 0, width: CELL_W, height: CELL_H };
  const pixels = noiseCell();
  const cleaned = cleanCell("main", rect, pixels);
  assert.equal(cleaned.badgeDetected, false);

  for (let y = 0; y < CELL_H; y += 1) {
    for (let x: number = 0; x < CELL_W; x += 1) {
      const offset = (y * CELL_W + x) * 4;
      assert.deepEqual(
        [cleaned.data[offset], cleaned.data[offset + 1], cleaned.data[offset + 2]],
        [pixels[offset], pixels[offset + 1], pixels[offset + 2]],
        `无干扰格 (${x},${y}) 不应改动`,
      );
    }
  }
});

test("合成格金色缎带：检出并填平缎带区", () => {
  const rect: PixelRect = { x: 0, y: 0, width: CELL_W, height: CELL_H };
  const pixels = noiseCell();
  const ribbon = cellOverlayRect("main", rect, "ribbon");
  assert.ok(ribbon, "主区应有缎带区");
  // 圆盘落在缎带区内，占该区面积 > 15%
  drawDisc(pixels, 40, 6, 5, [212, 175, 55]);

  const cleaned = cleanCell("main", rect, pixels);
  assert.equal(cleaned.badgeDetected, false, "金色不是角标红，不应检出角标");
  assertUniformFill(cleaned.data, CELL_W, ribbon, "缎带区");
});

test("cleanCell 复制输入：原像素不被修改", () => {
  const rect: PixelRect = { x: 0, y: 0, width: CELL_W, height: CELL_H };
  const pixels = noiseCell();
  drawDisc(pixels, 10, 10, 7, [200, 60, 70]);
  const snapshot = Uint8ClampedArray.from(pixels);
  cleanCell("main", rect, pixels);
  assert.deepEqual(pixels, snapshot);
});
