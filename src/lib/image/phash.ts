// 64-bit DCT pHash。纯函数、不依赖 DOM：Node 构建脚本与浏览器端的识别代码 import 同一份实现。
//
// 步骤：灰度（Rec.601 亮度）→ 面积平均缩放到 32×32 → 二维 DCT-II（正交归一化）→ 取左上 8×8 低频
// → 去掉直流分量 → 以其余 63 个系数的中位数为阈值，大于中位数记 1。
// 64 位里实际用了 63 位（第 i 个非直流系数对应第 i 位，按行优先），最高位恒为 0。
// 输出为 16 位小写十六进制；hammingDistance 用来比较两个哈希的位数差。

export const PHASH_SAMPLE_SIZE = 32;
export const PHASH_LOW_FREQ_SIZE = 8;
export const PHASH_HEX_LENGTH = 16;

const PHASH_PATTERN = /^[0-9a-f]{16}$/;

/** RGBA 像素（每像素 4 字节，忽略 alpha）转亮度，保留小数以便缩放时不丢精度 */
export function rgbaToGray(rgba: ArrayLike<number>, width: number, height: number): Float64Array {
  assertDimensions(width, height);
  if (rgba.length < width * height * 4) {
    throw new RangeError(`像素数据长度 ${rgba.length} 不足 ${width}×${height} 的 RGBA 所需`);
  }
  const gray = new Float64Array(width * height);
  for (let i = 0; i < gray.length; i += 1) {
    const offset = i * 4;
    gray[i] = 0.299 * rgba[offset] + 0.587 * rgba[offset + 1] + 0.114 * rgba[offset + 2];
  }
  return gray;
}

/**
 * 面积平均缩放：目标像素的值等于它覆盖的源区域的面积加权平均。
 * 缩小很多倍时比双线性更稳，不会漏采样。
 */
export function resizeArea(
  source: ArrayLike<number>,
  sourceWidth: number,
  sourceHeight: number,
  targetWidth: number,
  targetHeight: number,
): Float64Array {
  assertDimensions(sourceWidth, sourceHeight);
  assertDimensions(targetWidth, targetHeight);
  if (source.length < sourceWidth * sourceHeight) {
    throw new RangeError(`样本数量 ${source.length} 不足 ${sourceWidth}×${sourceHeight}`);
  }
  const target = new Float64Array(targetWidth * targetHeight);
  const scaleX = sourceWidth / targetWidth;
  const scaleY = sourceHeight / targetHeight;
  for (let y = 0; y < targetHeight; y += 1) {
    const top = y * scaleY;
    const bottom = (y + 1) * scaleY;
    for (let x = 0; x < targetWidth; x += 1) {
      const left = x * scaleX;
      const right = (x + 1) * scaleX;
      let sum = 0;
      for (let sy = Math.floor(top); sy < bottom; sy += 1) {
        const weightY = Math.min(bottom, sy + 1) - Math.max(top, sy);
        const row = Math.min(sy, sourceHeight - 1) * sourceWidth;
        for (let sx = Math.floor(left); sx < right; sx += 1) {
          const weightX = Math.min(right, sx + 1) - Math.max(left, sx);
          sum += source[row + Math.min(sx, sourceWidth - 1)] * weightX * weightY;
        }
      }
      target[y * targetWidth + x] = sum / (scaleX * scaleY);
    }
  }
  return target;
}

type DctTables = { cosine: Float64Array; scale: Float64Array };

const dctTables = new Map<number, DctTables>();

function tablesFor(size: number): DctTables {
  let tables = dctTables.get(size);
  if (!tables) {
    const cosine = new Float64Array(size * size);
    const scale = new Float64Array(size);
    for (let k = 0; k < size; k += 1) {
      scale[k] = k === 0 ? Math.sqrt(1 / size) : Math.sqrt(2 / size);
      for (let n = 0; n < size; n += 1) {
        cosine[k * size + n] = Math.cos((Math.PI * (2 * n + 1) * k) / (2 * size));
      }
    }
    tables = { cosine, scale };
    dctTables.set(size, tables);
  }
  return tables;
}

/** 正交归一化的二维 DCT-II：行、列各做一遍，能量守恒（Σx² = ΣX²） */
export function dct2d(input: ArrayLike<number>, size: number): Float64Array {
  if (!Number.isInteger(size) || size <= 0) {
    throw new RangeError(`DCT 尺寸必须是正整数，收到 ${size}`);
  }
  if (input.length < size * size) {
    throw new RangeError(`样本数量 ${input.length} 不足 ${size}×${size}`);
  }
  const { cosine, scale } = tablesFor(size);
  const rows = new Float64Array(size * size);
  for (let y = 0; y < size; y += 1) {
    for (let k = 0; k < size; k += 1) {
      let sum = 0;
      for (let x = 0; x < size; x += 1) {
        sum += input[y * size + x] * cosine[k * size + x];
      }
      rows[y * size + k] = sum * scale[k];
    }
  }
  const output = new Float64Array(size * size);
  for (let x = 0; x < size; x += 1) {
    for (let k = 0; k < size; k += 1) {
      let sum = 0;
      for (let y = 0; y < size; y += 1) {
        sum += rows[y * size + x] * cosine[k * size + y];
      }
      output[k * size + x] = sum * scale[k];
    }
  }
  return output;
}

function median(values: readonly number[]): number {
  const sorted = Float64Array.from(values).sort();
  return sorted[sorted.length >> 1];
}

/** 计算 RGBA 图像的 pHash，返回 16 位小写十六进制 */
export function phash(rgba: ArrayLike<number>, width: number, height: number): string {
  const gray = rgbaToGray(rgba, width, height);
  const small = resizeArea(gray, width, height, PHASH_SAMPLE_SIZE, PHASH_SAMPLE_SIZE);
  const coefficients = dct2d(small, PHASH_SAMPLE_SIZE);

  const lowFrequency: number[] = [];
  for (let v = 0; v < PHASH_LOW_FREQ_SIZE; v += 1) {
    for (let u = 0; u < PHASH_LOW_FREQ_SIZE; u += 1) {
      if (u !== 0 || v !== 0) {
        lowFrequency.push(coefficients[v * PHASH_SAMPLE_SIZE + u]);
      }
    }
  }
  const threshold = median(lowFrequency);

  let bits = 0n;
  for (let i = 0; i < lowFrequency.length; i += 1) {
    if (lowFrequency[i] > threshold) {
      bits |= 1n << BigInt(i);
    }
  }
  return bits.toString(16).padStart(PHASH_HEX_LENGTH, "0");
}

export function isPhash(value: unknown): value is string {
  return typeof value === "string" && PHASH_PATTERN.test(value);
}

/** 两个 pHash 之间不同的位数，越小越相似 */
export function hammingDistance(a: string, b: string): number {
  if (!isPhash(a) || !isPhash(b)) {
    throw new TypeError(`pHash 必须是 ${PHASH_HEX_LENGTH} 位小写十六进制字符串，收到 ${a} 与 ${b}`);
  }
  let difference = BigInt(`0x${a}`) ^ BigInt(`0x${b}`);
  let count = 0;
  while (difference !== 0n) {
    difference &= difference - 1n;
    count += 1;
  }
  return count;
}

function assertDimensions(width: number, height: number): void {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new RangeError(`尺寸必须是正整数，收到 ${width}×${height}`);
  }
}
