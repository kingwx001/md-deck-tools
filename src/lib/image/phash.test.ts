// pHash 的测试用合成图与真实重编码（sharp 缩放 + JPEG）来验证稳定性和区分度。
// 这里引用 sharp 只是为了制造「同一张图的另一种编码」，算法本身不依赖它。
import assert from "node:assert/strict";
import { test } from "node:test";
import sharp from "sharp";
import { dct2d, hammingDistance, isPhash, phash, resizeArea, rgbaToGray } from "./phash.ts";

type Rgb = [number, number, number];

/** 确定性的伪随机数（mulberry32），保证每次运行生成的图一致 */
function prng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (value: number) => Math.max(0, Math.min(255, Math.round(value)));

/** 像「卡片插图」的合成图：斜向渐变打底，叠几个柔和的圆斑，再加一点噪声 */
function drawArtwork(
  width: number,
  height: number,
  background: (x: number, y: number) => Rgb,
  blobs: Array<{ cx: number; cy: number; radius: number; color: Rgb }>,
  noiseSeed: number,
): Uint8ClampedArray {
  const random = prng(noiseSeed);
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = background(x / (width - 1), y / (height - 1));
      let rr = r;
      let gg = g;
      let bb = b;
      for (const blob of blobs) {
        const distance = Math.hypot(x - blob.cx * width, y - blob.cy * height) / (blob.radius * width);
        const weight = Math.max(0, 1 - distance * distance);
        rr += (blob.color[0] - rr) * weight;
        gg += (blob.color[1] - gg) * weight;
        bb += (blob.color[2] - bb) * weight;
      }
      const noise = (random() - 0.5) * 24;
      const offset = (y * width + x) * 4;
      rgba[offset] = clamp(rr + noise);
      rgba[offset + 1] = clamp(gg + noise);
      rgba[offset + 2] = clamp(bb + noise);
      rgba[offset + 3] = 255;
    }
  }
  return rgba;
}

const WIDTH = 400;
const HEIGHT = 580;

const dragon = drawArtwork(
  WIDTH,
  HEIGHT,
  (u, v) => [30 + 150 * u, 60 + 90 * v, 200 - 120 * u],
  [
    { cx: 0.4, cy: 0.35, radius: 0.35, color: [235, 240, 255] },
    { cx: 0.7, cy: 0.7, radius: 0.25, color: [20, 30, 90] },
  ],
  0xbeef,
);

const fortress = drawArtwork(
  WIDTH,
  HEIGHT,
  (u, v) => [220 - 170 * v, 120 + 100 * (1 - u), 40 + 60 * v],
  [
    { cx: 0.55, cy: 0.55, radius: 0.3, color: [60, 40, 20] },
    { cx: 0.15, cy: 0.15, radius: 0.2, color: [250, 230, 120] },
  ],
  0x1dea,
);

test("同一张图重复计算结果相同，alpha 不参与", () => {
  const first = phash(dragon, WIDTH, HEIGHT);
  const second = phash(dragon, WIDTH, HEIGHT);
  assert.equal(first, second);
  assert.ok(isPhash(first), `pHash 应为 16 位十六进制：${first}`);
  assert.equal(first, first.toLowerCase());
  // 最高位恒为 0（直流分量不参与）：第一个十六进制位小于 8
  assert.ok(first[0] < "8", `最高位应为 0：${first}`);

  const translucent = Uint8ClampedArray.from(dragon);
  for (let i = 3; i < translucent.length; i += 4) translucent[i] = 0;
  assert.equal(phash(translucent, WIDTH, HEIGHT), first);
});

test("缩放 50% 并以 JPEG 质量 70 重编码后汉明距离不超过 6", async () => {
  const original = phash(dragon, WIDTH, HEIGHT);
  const reencoded = await sharp(Buffer.from(dragon), { raw: { width: WIDTH, height: HEIGHT, channels: 4 } })
    .resize({ width: WIDTH / 2 })
    .jpeg({ quality: 70 })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  assert.equal(reencoded.info.width, WIDTH / 2);
  assert.equal(reencoded.info.height, HEIGHT / 2);
  const scaled = phash(reencoded.data, reencoded.info.width, reencoded.info.height);
  const distance = hammingDistance(original, scaled);
  assert.ok(distance <= 6, `缩放重编码后的距离 ${distance}（${original} vs ${scaled}）应不超过 6`);
});

test("两张明显不同的合成图汉明距离不小于 20", () => {
  const a = phash(dragon, WIDTH, HEIGHT);
  const b = phash(fortress, WIDTH, HEIGHT);
  const distance = hammingDistance(a, b);
  assert.ok(distance >= 20, `两张不同的图距离 ${distance}（${a} vs ${b}）应不小于 20`);
});

test("hammingDistance 与 isPhash", () => {
  assert.equal(hammingDistance("0123456789abcdef", "0123456789abcdef"), 0);
  assert.equal(hammingDistance("0000000000000000", "ffffffffffffffff"), 64);
  assert.equal(hammingDistance("0000000000000000", "0000000000000001"), 1);
  assert.equal(hammingDistance("8000000000000000", "0000000000000000"), 1);
  assert.equal(hammingDistance("fffffffffffffff0", "0fffffffffffffff"), 8);
  assert.throws(() => hammingDistance("123", "0123456789abcdef"), TypeError);
  assert.throws(() => hammingDistance("0123456789abcdeg", "0123456789abcdef"), TypeError);
  assert.equal(isPhash("0123456789ABCDEF"), false);
  assert.equal(isPhash(123), false);
});

test("rgbaToGray 用 Rec.601 亮度公式", () => {
  const gray = rgbaToGray([255, 0, 0, 255, 0, 255, 0, 9, 0, 0, 255, 0, 255, 255, 255, 128], 4, 1);
  assert.equal(gray.length, 4);
  assert.ok(Math.abs(gray[0] - 76.245) < 1e-9);
  assert.ok(Math.abs(gray[1] - 149.685) < 1e-9);
  assert.ok(Math.abs(gray[2] - 29.07) < 1e-9);
  assert.ok(Math.abs(gray[3] - 255) < 1e-9);
});

test("resizeArea 取面积加权平均", () => {
  assert.deepEqual([...resizeArea([0, 10, 20, 30], 2, 2, 1, 1)], [15]);
  assert.deepEqual([...resizeArea([0, 10, 20, 30], 2, 2, 2, 2)], [0, 10, 20, 30]);
  assert.deepEqual(
    [...resizeArea([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16], 4, 4, 2, 2)],
    [3.5, 5.5, 11.5, 13.5],
  );
  // 非整数倍缩放：落在两个源像素中间的目标像素按覆盖面积加权（有权重是小数，用近似比较）
  assertApproximatelyEqual([...resizeArea([0, 100], 2, 1, 3, 1)], [0, 50, 100]);
  assertApproximatelyEqual([...resizeArea([0, 100, 100], 3, 1, 2, 1)], [100 / 3, 100]);
  // 放大时每个目标像素落在一个源像素内，就是就近取值
  assert.deepEqual([...resizeArea([0, 100], 2, 1, 4, 1)], [0, 0, 100, 100]);
  // 面积平均
  const averaged = resizeArea([0, 0, 0, 300, 300, 300], 3, 2, 1, 1);
  assert.deepEqual([...averaged], [150]);
});

function assertApproximatelyEqual(actual: number[], expected: number[], tolerance = 1e-9): void {
  assert.equal(actual.length, expected.length);
  for (let i = 0; i < expected.length; i += 1) {
    assert.ok(Math.abs(actual[i] - expected[i]) <= tolerance, `第 ${i} 项：${actual[i]} ≠ ${expected[i]}`);
  }
}

test("dct2d 是正交归一变换：能量守恒，常量图只有直流分量", () => {
  const constant = dct2d(new Float64Array(64).fill(5), 8);
  assert.ok(Math.abs(constant[0] - 40) < 1e-9);
  for (let i = 1; i < 64; i += 1) assert.ok(Math.abs(constant[i]) < 1e-9, `非常量分量 ${i} 应为 0`);

  const random = prng(7);
  const input = Float64Array.from({ length: 64 }, () => random() * 2 - 1);
  const output = dct2d(input, 8);
  let inputEnergy = 0;
  let outputEnergy = 0;
  for (let i = 0; i < 64; i += 1) {
    inputEnergy += input[i] * input[i];
    outputEnergy += output[i] * output[i];
  }
  assert.ok(Math.abs(inputEnergy - outputEnergy) < 1e-9, `能量不守恒：${inputEnergy} vs ${outputEnergy}`);
  // 直流分量等于样本总和 / 尺寸
  let sum = 0;
  for (const value of input) sum += value;
  assert.ok(Math.abs(output[0] - sum / 8) < 1e-9);
});

test("尺寸或数据长度非法时抛出 RangeError", () => {
  assert.throws(() => phash(dragon, 0, HEIGHT), RangeError);
  assert.throws(() => phash(new Uint8ClampedArray(8), 10, 10), RangeError);
  assert.throws(() => dct2d([1, 2, 3], 2), RangeError);
});
