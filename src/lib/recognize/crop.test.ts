// 2.3 裁剪测试：格像素 → 插图区 RGBA。尺寸比例与 artwork.ts 的标定一致、内容逐字节对得上源图子块、
// 极小格钳制不越界、非法尺寸透传 RangeError。

import assert from "node:assert/strict";
import { test } from "node:test";

import { ARTWORK_CROPS, cropRectPixels } from "../image/artwork.ts";
import { cropArtwork } from "./crop.ts";

const CELL_W = 50;
const CELL_H = 78;
const CELL = { x: 0, y: 0, width: CELL_W, height: CELL_H };

/** 每个像素带唯一坐标编码的合成格：R=x*5、G=y*3、B=7 */
function paintCell(): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(CELL_W * CELL_H * 4);
  for (let y = 0; y < CELL_H; y += 1) {
    for (let x = 0; x < CELL_W; x += 1) {
      const offset = (y * CELL_W + x) * 4;
      pixels[offset] = (x * 5) % 256;
      pixels[offset + 1] = (y * 3) % 256;
      pixels[offset + 2] = 7;
      pixels[offset + 3] = 255;
    }
  }
  return pixels;
}

function pixelAt(pixels: Uint8ClampedArray, width: number, x: number, y: number): number[] {
  const offset = (y * width + x) * 4;
  return [pixels[offset], pixels[offset + 1], pixels[offset + 2], pixels[offset + 3]];
}

function assertSubBlock(
  crop: { data: Uint8ClampedArray; width: number },
  source: Uint8ClampedArray,
  box: { x: number; y: number; width: number; height: number },
): void {
  for (let y = 0; y < box.height; y += 1) {
    for (let x = 0; x < box.width; x += 1) {
      assert.deepEqual(
        pixelAt(crop.data, crop.width, x, y),
        pixelAt(source, CELL_W, box.x + x, box.y + y),
        `裁剪输出 (${x},${y}) 应等于源图 (${box.x + x},${box.y + y})`,
      );
    }
  }
}

test("标准裁剪：尺寸符合标定比例，内容等于源图对应子块", () => {
  const source = paintCell();
  const crop = cropArtwork("standard", CELL, source);
  const box = cropRectPixels(CELL_W, CELL_H, ARTWORK_CROPS.standard);
  assert.deepEqual(
    { width: crop.width, height: crop.height },
    { width: box.width, height: box.height },
    "输出尺寸应与标定裁剪框一致",
  );
  // 比例概算：宽占比 ≈ right-left（±0.03），防错拿别的框
  assert.ok(
    Math.abs(crop.width / CELL_W - (ARTWORK_CROPS.standard.right - ARTWORK_CROPS.standard.left)) < 0.03,
    `宽占比 ${crop.width / CELL_W} 应 ≈ ${ARTWORK_CROPS.standard.right - ARTWORK_CROPS.standard.left}`,
  );
  assert.ok(
    Math.abs(crop.height / CELL_H - (ARTWORK_CROPS.standard.bottom - ARTWORK_CROPS.standard.top)) < 0.03,
    `高占比 ${crop.height / CELL_H} 应 ≈ ${ARTWORK_CROPS.standard.bottom - ARTWORK_CROPS.standard.top}`,
  );
  assert.equal(crop.data.length, crop.width * crop.height * 4);
  assertSubBlock(crop, source, box);
});

test("灵摆裁剪：尺寸更窄更矮（刻度尺与效果文本不进哈希），内容正确", () => {
  const source = paintCell();
  const crop = cropArtwork("pendulum", CELL, source);
  const box = cropRectPixels(CELL_W, CELL_H, ARTWORK_CROPS.pendulum);
  assert.deepEqual({ width: crop.width, height: crop.height }, { width: box.width, height: box.height });
  assert.ok(crop.width < cropRectPixels(CELL_W, CELL_H, ARTWORK_CROPS.standard).width, "灵摆框应比标准框窄");
  assert.ok(crop.height < cropRectPixels(CELL_W, CELL_H, ARTWORK_CROPS.standard).height, "灵摆框应比标准框矮");
  assertSubBlock(crop, source, box);
});

test("极小格：钳制到至少 1×1，不越界不抛错", () => {
  const source = paintCell();
  const tiny = { x: 0, y: 0, width: 3, height: 3 };
  const crop = cropArtwork("standard", tiny, source);
  const box = cropRectPixels(3, 3, ARTWORK_CROPS.standard);
  assert.deepEqual({ width: crop.width, height: crop.height }, { width: box.width, height: box.height });
  assert.ok(crop.width >= 1 && crop.height >= 1);
  assert.ok(crop.width <= 3 && crop.height <= 3, "钳制后不应越出源格");
});

test("非法格尺寸：RangeError 透传（与 cropRgba 同源）", () => {
  const source = paintCell();
  assert.throws(() => cropArtwork("standard", { x: 0, y: 0, width: 0, height: 78 }, source), RangeError);
  assert.throws(() => cropArtwork("pendulum", { x: 0, y: 0, width: 50, height: -1 }, source), RangeError);
  // 像素数据太短同样拒收
  assert.throws(() => cropArtwork("standard", CELL, new Uint8ClampedArray(4)), RangeError);
});

test("裁剪不改输入", () => {
  const source = paintCell();
  const snapshot = Uint8ClampedArray.from(source);
  cropArtwork("standard", CELL, source);
  cropArtwork("pendulum", CELL, source);
  assert.deepEqual(source, snapshot);
});
