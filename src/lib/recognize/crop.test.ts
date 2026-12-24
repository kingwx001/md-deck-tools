// 2.3 裁剪测试：格像素 → 插图查询区 RGBA。标准卡走 Q 查询窗（layout.ts cellQueryRect）、
// 灵摆卡沿用 REFERENCE_ARTWORK_CROPS 比例窗；尺寸与标定一致、内容逐字节对得上源图子块、
// 极小格钳制不越界、非法尺寸透传 RangeError。

import assert from "node:assert/strict";
import { test } from "node:test";

import { REFERENCE_ARTWORK_CROPS, cropRectPixels } from "../image/artwork.ts";
import { cellQueryRect, type PixelRect } from "./layout.ts";
import { cropArtwork } from "./crop.ts";

const CELL_W = 50;
const CELL_H = 78;
const CELL: PixelRect = { x: 0, y: 0, width: CELL_W, height: CELL_H };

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

test("标准裁剪：Q 查询窗尺寸符合 2026-12-24 标定，内容等于源图对应子块", () => {
  const source = paintCell();
  const crop = cropArtwork("main", "standard", CELL, source);
  const box = cellQueryRect("main", CELL);
  assert.deepEqual(box, { x: 8, y: 18, width: 38, height: 37 });
  assert.deepEqual(
    { width: crop.width, height: crop.height },
    { width: box.width, height: box.height },
    "输出尺寸应与 Q 查询窗一致",
  );
  // 比例概算：宽占比 ≈ 38/50、高占比 ≈ 37/78（±0.03），防错拿别的框
  assert.ok(Math.abs(crop.width / CELL_W - 38 / 50) < 0.03, `宽占比 ${crop.width / CELL_W} 应 ≈ ${38 / 50}`);
  assert.ok(Math.abs(crop.height / CELL_H - 37 / 78) < 0.03, `高占比 ${crop.height / CELL_H} 应 ≈ ${37 / 78}`);
  assert.equal(crop.data.length, crop.width * crop.height * 4);
  assertSubBlock(crop, source, box);
});

test("灵摆裁剪：沿用旧比例窗（刻度尺与效果文本不进哈希），比 Q 窗窄，内容正确", () => {
  const source = paintCell();
  const crop = cropArtwork("main", "pendulum", CELL, source);
  const box = cropRectPixels(CELL_W, CELL_H, REFERENCE_ARTWORK_CROPS.pendulum);
  assert.deepEqual(box, { x: 8, y: 9, width: 34, height: 39 });
  assert.deepEqual({ width: crop.width, height: crop.height }, { width: box.width, height: box.height });
  assert.ok(crop.width < cellQueryRect("main", CELL).width, "灵摆框应比标准 Q 窗窄");
  assertSubBlock(crop, source, box);
});

test("极小格：查询窗钳制到格内，不越界不抛错", () => {
  const source = paintCell();
  const tiny: PixelRect = { x: 0, y: 0, width: 3, height: 3 };
  const crop = cropArtwork("main", "standard", tiny, source);
  const box = cellQueryRect("main", tiny);
  // 3×3 格：查询窗约 2×2，锚点四舍五入后 x/y 落在 0–1 之间，断言钳制契约（格内、≥1）而非具体偏移
  assert.deepEqual({ width: box.width, height: box.height }, { width: 2, height: 2 });
  assert.ok(box.x >= 0 && box.y >= 0, `查询窗偏移 ${JSON.stringify(box)} 应为非负`);
  assert.ok(box.x + box.width <= 3 && box.y + box.height <= 3, `查询窗 ${JSON.stringify(box)} 应钳制在格内`);
  assert.deepEqual({ width: crop.width, height: crop.height }, { width: box.width, height: box.height });
  assert.ok(crop.width >= 1 && crop.height >= 1);
  assert.ok(crop.width <= 3 && crop.height <= 3, "钳制后不应越出源格");
});

test("非法格尺寸：RangeError 透传（与 cropRgbaPixels 同源）", () => {
  const source = paintCell();
  assert.throws(() => cropArtwork("main", "standard", { x: 0, y: 0, width: 0, height: 78 }, source), RangeError);
  assert.throws(() => cropArtwork("main", "pendulum", { x: 0, y: 0, width: 50, height: -1 }, source), RangeError);
  // 像素数据太短同样拒收
  assert.throws(() => cropArtwork("main", "standard", CELL, new Uint8ClampedArray(4)), RangeError);
});

test("裁剪不改输入", () => {
  const source = paintCell();
  const snapshot = Uint8ClampedArray.from(source);
  cropArtwork("main", "standard", CELL, source);
  cropArtwork("main", "pendulum", CELL, source);
  assert.deepEqual(source, snapshot);
});
