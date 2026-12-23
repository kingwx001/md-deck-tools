// yolo-head 纯函数测试：letterbox 几何、head 解码（含形状校验）、NMS 抑制行为、坐标反变换
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  boxIou,
  decodeV8Head,
  letterbox,
  nonMaxSuppression,
  unletterbox,
  type HeadCandidate,
} from "./yolo-head.ts";

test("letterbox 等比缩放居中：竖图上下填充、横图左右填充", () => {
  const portrait = letterbox(719, 802, 640);
  assert.ok(Math.abs(portrait.scale - 640 / 802) < 1e-9);
  assert.ok(Math.abs(portrait.contentWidth - (719 * 640) / 802) < 1e-9);
  assert.ok(portrait.padX > 0);
  assert.ok(Math.abs(portrait.padY) < 1e-9);

  const landscape = letterbox(1600, 900, 640);
  assert.ok(Math.abs(landscape.scale - 640 / 1600) < 1e-9);
  assert.ok(landscape.padX < 1e-9);
  assert.ok(landscape.padY > 0);
});

test("letterbox 非法输入抛 RangeError", () => {
  assert.throws(() => letterbox(0, 100, 640), RangeError);
  assert.throws(() => letterbox(100, -1, 640), RangeError);
  assert.throws(() => letterbox(100, 100, 0), RangeError);
});

test("decodeV8Head 解码 [1,5,8400] 单类输出并按分数过滤", () => {
  const anchors = 3;
  const dims = [1, 5, anchors];
  // 行主序：通道 c 的锚 a 在 c*anchors + a
  const output = new Float32Array(5 * anchors);
  // 锚 0：分数 0.9 的高分框
  output[0] = 100; // cx
  output[anchors] = 120; // cy
  output[anchors * 2] = 40; // w
  output[anchors * 3] = 60; // h
  output[anchors * 4] = 0.9;
  // 锚 1：分数 0.1 被过滤
  output[1] = 300;
  output[anchors + 1] = 300;
  output[anchors * 2 + 1] = 40;
  output[anchors * 3 + 1] = 60;
  output[anchors * 4 + 1] = 0.1;
  // 锚 2：分数 0.5 保留
  output[2] = 500;
  output[anchors + 2] = 500;
  output[anchors * 2 + 2] = 40;
  output[anchors * 3 + 2] = 60;
  output[anchors * 4 + 2] = 0.5;

  const found = decodeV8Head(output, dims, 0.25);
  assert.equal(found.length, 2);
  // Float32 精度：0.9 存进去是 0.899999976…
  assert.ok(Math.abs(found[0].confidence - 0.9) < 1e-6);
  assert.equal(found[0].centerX, 100);
  assert.equal(found[0].height, 60);
  assert.ok(Math.abs(found[1].confidence - 0.5) < 1e-6);
  // 全部低于阈值 → 空
  assert.deepEqual(decodeV8Head(output, dims, 0.95), []);
});

test("decodeV8Head 多类取最大分；形状非法抛 RangeError", () => {
  const anchors = 2;
  const dims = [1, 6, anchors]; // 2 类
  const output = new Float32Array(6 * anchors);
  output[anchors * 4] = 0.3; // 锚0 类0
  output[anchors * 5] = 0.7; // 锚0 类1 ← 最大
  output[anchors * 4 + 1] = 0.2;
  output[anchors * 5 + 1] = 0.2; // 锚1 两类都低于阈值 → 过滤
  const found = decodeV8Head(output, dims, 0.25);
  assert.equal(found.length, 1);
  assert.ok(Math.abs(found[0].confidence - 0.7) < 1e-6);

  assert.throws(() => decodeV8Head(new Float32Array(4), [1, 4, 1], 0.25), RangeError);
  assert.throws(() => decodeV8Head(new Float32Array(10), [2, 5, 1], 0.25), RangeError);
  assert.throws(() => decodeV8Head(new Float32Array(3), [1, 3, 1], 0.25), RangeError);
  // 数据长度不足 通道 × 锚
  assert.throws(() => decodeV8Head(new Float32Array(4), [1, 5, 1], 0.25), RangeError);
  assert.throws(() => decodeV8Head(new Float32Array(10), [1, 5, 3], 0.25), RangeError);
});

test("boxIou 相交与不相交", () => {
  const a = { x1: 0, y1: 0, x2: 10, y2: 10 };
  assert.equal(boxIou(a, { x1: 0, y1: 0, x2: 10, y2: 10 }), 1);
  // 交 5×10=50，并 100+100−50=150
  assert.ok(Math.abs(boxIou(a, { x1: 5, y1: 0, x2: 15, y2: 10 }) - 1 / 3) < 1e-9);
  assert.equal(boxIou(a, { x1: 20, y1: 0, x2: 30, y2: 10 }), 0);
  assert.equal(boxIou(a, { x1: 2, y1: 2, x2: 8, y2: 8 }), 0.36);
});

test("nonMaxSuppression 高分抑制重叠低分，保留下标按分数降序", () => {
  const candidates: HeadCandidate[] = [
    { centerX: 50, centerY: 50, width: 40, height: 40, confidence: 0.9 }, // 0：与 1 重叠 0.875 → 抑制 1
    { centerX: 55, centerY: 50, width: 40, height: 40, confidence: 0.8 }, // 1
    { centerX: 500, centerY: 500, width: 40, height: 40, confidence: 0.7 }, // 2：远处 → 保留
    { centerX: 300, centerY: 300, width: 40, height: 40, confidence: 0.95 }, // 3：最高分，先出
  ];
  assert.deepEqual(nonMaxSuppression(candidates, 0.45), [3, 0, 2]);
  // 阈值是「≥ 即抑制」：IoU 恰为 0.5（30×30 的框错开 10：交 600，并 1200）
  const half: HeadCandidate[] = [
    { centerX: 50, centerY: 50, width: 30, height: 30, confidence: 0.9 },
    { centerX: 60, centerY: 50, width: 30, height: 30, confidence: 0.8 },
  ];
  assert.equal(boxIou({ x1: 35, y1: 35, x2: 65, y2: 65 }, { x1: 45, y1: 35, x2: 75, y2: 65 }), 0.5);
  assert.deepEqual(nonMaxSuppression(half, 0.5), [0]);
  assert.deepEqual(nonMaxSuppression(half, 0.51), [0, 1]);
  assert.deepEqual(nonMaxSuppression([], 0.45), []);
});

test("nonMaxSuppression 满编网格 75 格互不抑制，重复框只留最高分", () => {
  const cells: HeadCandidate[] = [];
  for (let i = 0; i < 60; i += 1) {
    cells.push({ centerX: 71.7 + (i % 12) * 51.8 + 25.15, centerY: 106 + Math.floor(i / 12) * 87.5 + 39, width: 50.3, height: 78, confidence: 0.9 });
  }
  for (let i = 0; i < 15; i += 1) {
    cells.push({ centerX: 70.5 + (i % 10) * 63.3 + 26.7, centerY: 581 + Math.floor(i / 10) * 90 + 38.5, width: 53.4, height: 77, confidence: 0.9 });
  }
  const duplicate: HeadCandidate = { ...cells[0], centerX: cells[0].centerX + 2, confidence: 0.6 };
  const kept = nonMaxSuppression([...cells, duplicate, { ...cells[0], confidence: 0.95 }], 0.45);
  assert.equal(kept.length, 75);
  // 同一格的三个框（0.9 / 0.6 / 0.95）只留 0.95 那个（下标 76），其余 74 格各留一个
  assert.ok(kept.includes(76));
  assert.ok(!kept.includes(0) && !kept.includes(75));
});

test("unletterbox 反变换回原图坐标并钳制越界", () => {
  const letter = letterbox(719, 802, 640);
  const candidate: HeadCandidate = { centerX: 320, centerY: 320, width: 40, height: 62, confidence: 0.9 };
  const box = unletterbox(candidate, letter, 719, 802);
  assert.ok(box.x >= 0 && box.y >= 0);
  assert.ok(box.x + box.width <= 719 + 1e-9);
  assert.ok(box.y + box.height <= 802 + 1e-9);
  // 往返一致性：letterbox 正变换（手算）→ unletterbox 应还原
  const srcBox = { x: 100, y: 200, width: 50, height: 78 };
  const lbCenterX = (srcBox.x + srcBox.width / 2) * letter.scale + letter.padX;
  const lbCenterY = (srcBox.y + srcBox.height / 2) * letter.scale + letter.padY;
  const round = unletterbox(
    { centerX: lbCenterX, centerY: lbCenterY, width: srcBox.width * letter.scale, height: srcBox.height * letter.scale, confidence: 1 },
    letter,
    719,
    802,
  );
  assert.ok(Math.abs(round.x - srcBox.x) < 1);
  assert.ok(Math.abs(round.y - srcBox.y) < 1);
  assert.ok(Math.abs(round.width - srcBox.width) < 1);
  assert.ok(Math.abs(round.height - srcBox.height) < 1);

  // 完全落在填充区的框被钳成 0 尺寸，不报负值
  const padded = unletterbox({ centerX: 2, centerY: 2, width: 4, height: 4, confidence: 0.5 }, letter, 719, 802);
  assert.ok(padded.width >= 0 && padded.height >= 0);
  assert.ok(padded.x >= 0 && padded.y >= 0);
});
