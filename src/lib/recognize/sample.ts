// 真实截图样本的测试 fixture：工程根 md-screenshot.png（719×802，「卡组编辑」布局裁剪面板）。
// 只在 node --test 里用 sharp（devDependency）解码；运行时代码不得 import 本模块。
// 样本是只读标定基准，内容改动会使下面的测试失败——这是有意的防漂移设计。

import { readFile } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

import type { GrayImage } from "./grid.ts";

export const SAMPLE_PATH = path.resolve(import.meta.dirname, "../../../md-screenshot.png");

/** 解码样本为 0–255 灰度（Rec.709 单通道，与探针标定一致） */
export async function loadSampleImage(): Promise<GrayImage> {
  const { data, info } = await sharp(SAMPLE_PATH).grayscale().raw().toBuffer({ resolveWithObject: true });
  const gray = new Float64Array(info.width * info.height);
  for (let i = 0; i < gray.length; i += 1) gray[i] = data[i];
  return { gray, width: info.width, height: info.height };
}

/** 解码样本为 RGBA 像素（红色角标判定等彩色分析用；与 phash / cropRgba 的输入格式一致） */
export async function loadSampleRgba(): Promise<{ data: Uint8ClampedArray; width: number; height: number }> {
  const { data, info } = await sharp(SAMPLE_PATH).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.length), width: info.width, height: info.height };
}

/** 样本字节，供需要原始字节比对（防改动）的测试用 */
export async function readSampleBytes(): Promise<Buffer> {
  return readFile(SAMPLE_PATH);
}
