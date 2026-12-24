import assert from "node:assert/strict";
import { test } from "node:test";

import {
  DECK_EDIT_LAYOUT,
  DECK_VIEW_LAYOUT,
  EMPTY_CELL_STD_MAX,
  FILLED_CELL_STD_MIN,
  SAMPLE_IMAGE,
  cellOverlayRects,
  cellQueryRect,
  isIdentifiableCellSize,
  layoutSlots,
  scaleLayout,
  zoneSlots,
} from "./layout.ts";

test("卡组编辑布局：主区 12 列 × 5 行恰好 60 格", () => {
  const slots = zoneSlots(DECK_EDIT_LAYOUT.zones.main);
  assert.equal(slots.length, 60);
  assert.ok(slots.every((slot) => slot.zone === "main"));
  // 第 1 行 12 格、第 5 行 12 格，行号 0–4
  assert.equal(slots.filter((slot) => slot.row === 0).length, 12);
  assert.equal(slots.filter((slot) => slot.row === 4).length, 12);
  assert.deepEqual(
    slots.map((slot) => slot.row),
    Array.from({ length: 60 }, (_, index) => Math.floor(index / 12)),
  );
});

test("卡组编辑布局：额外区容量 15 → 第一行 10 格 + 第二行 5 格", () => {
  const slots = zoneSlots(DECK_EDIT_LAYOUT.zones.extra);
  assert.equal(slots.length, 15);
  assert.ok(slots.every((slot) => slot.zone === "extra"));
  assert.equal(slots.filter((slot) => slot.row === 0).length, 10);
  assert.equal(slots.filter((slot) => slot.row === 1).length, 5);
  // 第二行只到第 5 列
  assert.deepEqual(slots.filter((slot) => slot.row === 1).map((slot) => slot.column), [0, 1, 2, 3, 4]);
});

test("卡组编辑布局：格位落在标定样本图像内，首格贴合标定原点", () => {
  for (const slot of layoutSlots(DECK_EDIT_LAYOUT)) {
    assert.ok(slot.rect.x >= 0, `x 越界：${JSON.stringify(slot.rect)}`);
    assert.ok(slot.rect.y >= 0, `y 越界：${JSON.stringify(slot.rect)}`);
    assert.ok(slot.rect.x + slot.rect.width <= SAMPLE_IMAGE.width, `右越界：${JSON.stringify(slot.rect)}`);
    assert.ok(slot.rect.y + slot.rect.height <= SAMPLE_IMAGE.height, `下越界：${JSON.stringify(slot.rect)}`);
  }
  const first = DECK_EDIT_LAYOUT.zones.main;
  const slot0 = zoneSlots(first)[0];
  // 标定原点 (71.7, 106)，格约 50×78
  assert.ok(Math.abs(slot0.rect.x - first.origin.x) <= 1);
  assert.ok(Math.abs(slot0.rect.y - first.origin.y) <= 1);
  assert.equal(slot0.rect.width, Math.round(first.cell.width));
  assert.equal(slot0.rect.height, Math.round(first.cell.height));
});

test("卡组编辑布局：主区与额外区行带不重叠（区间隔出深色带）", () => {
  const main = zoneSlots(DECK_EDIT_LAYOUT.zones.main);
  const extra = zoneSlots(DECK_EDIT_LAYOUT.zones.extra);
  const mainBottom = Math.max(...main.map((slot) => slot.rect.y + slot.rect.height));
  const extraTop = Math.min(...extra.map((slot) => slot.rect.y));
  assert.ok(extraTop >= mainBottom, `额外区顶 ${extraTop} 不应高于主区底 ${mainBottom}`);
});

test("查看卡组布局：10 列，主 60 格 + 额外 15 格", () => {
  assert.equal(DECK_VIEW_LAYOUT.zones.main.columns, 10);
  assert.equal(DECK_VIEW_LAYOUT.zones.extra.columns, 10);
  const slots = layoutSlots(DECK_VIEW_LAYOUT);
  assert.equal(slots.filter((slot) => slot.zone === "main").length, 60);
  assert.equal(slots.filter((slot) => slot.zone === "extra").length, 15);
});

test("查询窗：主/额外区 2026-12-24 标定值（格内相对坐标），输出整数且钳制在格内，其他分辨率等比缩放", () => {
  // 标定样本（719×802）：主区格 50×78 → x+8、round(78/2)−21=18、38×37；额外区格 49 宽 → x 偏移 6
  const main = cellQueryRect("main", { x: 72, y: 106, width: 50, height: 78 });
  assert.deepEqual(main, { x: 8, y: 18, width: 38, height: 37 });
  const extra = cellQueryRect("extra", { x: 70, y: 581, width: 49, height: 77 });
  assert.deepEqual(extra, { x: 6, y: 18, width: 38, height: 37 });
  // 2× 分辨率等比缩放
  const scaled = cellQueryRect("main", { x: 0, y: 0, width: 100, height: 156 });
  assert.deepEqual(scaled, { x: 16, y: 36, width: 76, height: 74 });
  // 极小格钳制在格内
  const tiny = cellQueryRect("main", { x: 0, y: 0, width: 3, height: 3 });
  assert.ok(tiny.x >= 0 && tiny.y >= 0);
  assert.ok(tiny.x + tiny.width <= 3 && tiny.y + tiny.height <= 3);
  assert.ok(tiny.width >= 1 && tiny.height >= 1);
});

test("干扰区：角标与缎带矩形在格内，名条只属于额外区", () => {
  const cell = { x: 72, y: 106, width: 50, height: 78 };
  const mainRects = cellOverlayRects("main", cell);
  // 主区：角标 + 缎带，无名条
  assert.equal(mainRects.length, 2);
  for (const rect of mainRects) {
    assert.ok(rect.x >= cell.x && rect.y >= cell.y);
    assert.ok(rect.x + rect.width <= cell.x + cell.width);
    assert.ok(rect.y + rect.height <= cell.y + cell.height);
    assert.ok(rect.width > 0 && rect.height > 0);
  }
  // 角标在左上（起点即格左上角），缎带在右上
  const [badge, ribbon] = mainRects;
  assert.equal(badge.x, cell.x);
  assert.equal(badge.y, cell.y);
  assert.ok(ribbon.x + ribbon.width === cell.x + cell.width);
  // 额外区：角标 + 缎带 + 名条
  assert.equal(cellOverlayRects("extra", cell).length, 3);
});

test("缩放：scaleLayout 等比缩放原点、格距与格尺寸", () => {
  const scaled = scaleLayout(DECK_EDIT_LAYOUT, 2);
  const origin = DECK_EDIT_LAYOUT.zones.main.origin;
  assert.ok(Math.abs(scaled.zones.main.origin.x - origin.x * 2) < 1e-9);
  assert.ok(Math.abs(scaled.zones.main.pitch.y - DECK_EDIT_LAYOUT.zones.main.pitch.y * 2) < 1e-9);
  assert.equal(scaled.zones.main.columns, 12);
  assert.equal(scaled.zones.extra.capacity, 15);
  assert.throws(() => scaleLayout(DECK_EDIT_LAYOUT, 0), RangeError);
  assert.throws(() => scaleLayout(DECK_EDIT_LAYOUT, Number.NaN), RangeError);
});

test("格尺寸可识别下限：样本格通过，过小格拒绝", () => {
  assert.ok(isIdentifiableCellSize({ x: 0, y: 0, width: 50, height: 78 }));
  assert.ok(!isIdentifiableCellSize({ x: 0, y: 0, width: 20, height: 30 }));
  assert.ok(!isIdentifiableCellSize({ x: 0, y: 0, width: 50, height: 10 }));
});

test("空格 / 有卡格阈值：标定值夹在真实观测之间", () => {
  // 标定：空槽 std ≤ 6、有卡格 ≥ 40 → 阈值取中间留余量
  assert.ok(EMPTY_CELL_STD_MAX > 6 && EMPTY_CELL_STD_MAX < 40);
  assert.ok(FILLED_CELL_STD_MIN > 6 && FILLED_CELL_STD_MIN < 40);
  assert.ok(FILLED_CELL_STD_MIN > EMPTY_CELL_STD_MAX, "两阈值之间应留出不确定带");
});

test("非法几何：列数 < 1 或容量 < 0 抛 RangeError", () => {
  assert.throws(
    () => zoneSlots({ ...DECK_EDIT_LAYOUT.zones.main, columns: 0 }),
    RangeError,
  );
  assert.throws(
    () => zoneSlots({ ...DECK_EDIT_LAYOUT.zones.main, capacity: -1 }),
    RangeError,
  );
});
