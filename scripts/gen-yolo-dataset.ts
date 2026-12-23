// 生成 YOLO 合成训练集：node scripts/gen-yolo-dataset.ts [--count 560] [--seed 42]
//   [--cache scripts/.cache/cards_small] [--out scripts/.cache/yolo-dataset]
// 产物：train/val 成对 .jpg + .txt（YOLO 归一化 xywh，单类 card）+ dataset.yaml。
import { generateDataset } from "./lib/yolo-synth.ts";

function flag(name: string, fallback: string): string {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 && process.argv[index + 1] !== undefined ? process.argv[index + 1] : fallback;
}

const count = Number(flag("count", "560"));
const seed = Number(flag("seed", "42"));
const cacheDir = flag("cache", "scripts/.cache/cards_small");
const outDir = flag("out", "scripts/.cache/yolo-dataset");

if (!Number.isInteger(count) || count < 1 || !Number.isInteger(seed)) {
  console.error("用法: node scripts/gen-yolo-dataset.ts [--count N] [--seed N] [--cache DIR] [--out DIR]");
  process.exit(1);
}

console.log(`生成合成数据集：count=${count} seed=${seed}\n  卡图: ${cacheDir}\n  输出: ${outDir}`);
const result = await generateDataset({ count, seed, cacheDir, outDir });
console.log(`完成：train ${result.train} 张，val ${result.val} 张，dataset.yaml 已写入`);
