// 插图裁剪的测试：比例换算成像素边界、像素裁剪、卡片类别判定。
import assert from "node:assert/strict";
import { test } from "node:test";
import { ARTWORK_CROPS, cardKindOfType, cropRectPixels, cropRgba } from "./artwork.ts";

test("裁剪比例在参考图尺寸下落在量得的插图框内，换别的尺寸按比例缩放", () => {
  // 268×391 上往里收 4 像素后的插图框：标准卡 x 37–232、y 44–284，灵摆卡 x 42–227、y 44–241
  assert.deepEqual(cropRectPixels(268, 391, ARTWORK_CROPS.standard), { x: 37, y: 44, width: 195, height: 240 });
  assert.deepEqual(cropRectPixels(268, 391, ARTWORK_CROPS.pendulum), { x: 42, y: 44, width: 185, height: 197 });
  // 一半尺寸
  assert.deepEqual(cropRectPixels(134, 196, ARTWORK_CROPS.standard), { x: 18, y: 22, width: 98, height: 120 });
  // 截图里的卡可能很大
  assert.deepEqual(cropRectPixels(536, 782, ARTWORK_CROPS.pendulum), { x: 84, y: 88, width: 370, height: 394 });
});

test("裁剪框被限制在图像内，宽高至少为 1；尺寸非法时抛错", () => {
  assert.deepEqual(cropRectPixels(100, 100, { left: -1, top: -1, right: 2, bottom: 2 }), { x: 0, y: 0, width: 100, height: 100 });
  // 右、下边界比左、上还小：夹成 1 像素而不是负宽高
  assert.deepEqual(cropRectPixels(100, 100, { left: 0.9, top: 0.9, right: 0.5, bottom: 0.5 }), { x: 90, y: 90, width: 1, height: 1 });
  // 右、下越界：夹到图像边缘
  assert.deepEqual(cropRectPixels(100, 100, { left: 0.9, top: 0.9, right: 2, bottom: 2 }), { x: 90, y: 90, width: 10, height: 10 });
  assert.deepEqual(cropRectPixels(1, 1, { left: 0.5, top: 0.5, right: 0.5, bottom: 0.5 }), { x: 0, y: 0, width: 1, height: 1 });
  assert.throws(() => cropRectPixels(0, 10, ARTWORK_CROPS.standard), RangeError);
  assert.throws(() => cropRectPixels(10.5, 10, ARTWORK_CROPS.standard), RangeError);
});

test("cropRgba 按像素框取出紧凑的 RGBA 数据", () => {
  // 4×3，每个像素的 RGBA 分别是 (序号, 序号 + 100, 序号 + 200, 255)
  const width = 4;
  const height = 3;
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let index = 0; index < width * height; index += 1) {
    rgba.set([index, index + 100, index + 200, 255], index * 4);
  }

  const crop = cropRgba(rgba, width, height, { left: 0.25, top: 1 / 3, right: 0.75, bottom: 1 });
  assert.deepEqual([crop.width, crop.height], [2, 2]);
  // 第 1 行的第 1、2 列，第 2 行的第 1、2 列（像素序号 5、6、9、10）
  assert.deepEqual(
    [...crop.data],
    [5, 105, 205, 255, 6, 106, 206, 255, 9, 109, 209, 255, 10, 110, 210, 255],
  );

  // 整张图原样取出
  const whole = cropRgba(rgba, width, height, { left: 0, top: 0, right: 1, bottom: 1 });
  assert.deepEqual([...whole.data], [...rgba]);

  assert.throws(() => cropRgba(new Uint8ClampedArray(8), 4, 3, ARTWORK_CROPS.standard), RangeError);
});

test("卡片类型串里带 Pendulum 的是灵摆卡", () => {
  for (const type of [
    "Pendulum Effect Monster",
    "Pendulum Normal Monster",
    "Pendulum Tuner Effect Monster",
    "XYZ Pendulum Effect Monster",
    "Synchro Pendulum Effect Monster",
    "Pendulum Effect Fusion Monster",
  ]) {
    assert.equal(cardKindOfType(type), "pendulum", type);
  }
  for (const type of ["Effect Monster", "Normal Monster", "Spell Card", "Trap Card", "Link Monster", "Token", "", "Synchro Monster"]) {
    assert.equal(cardKindOfType(type), "standard", type);
  }
});
