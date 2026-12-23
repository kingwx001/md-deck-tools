#!/usr/bin/env node
// YOLO 模型真样本验收：用生产同栈（sharp 解码 + onnxruntime-node 推理 + 检测头解码/NMS）
// 对真实截图跑服务端检框，与标定布局 zoneSlots(DECK_EDIT_LAYOUT) 的 75 个格位逐一对齐。
//
// 门槛（不达标 exit 1）：
//   1. 命中率 ≥ 90%：75 个标定格位中，IoU ≥ 0.5 命中至少一个检出框的比例
//   2. 误检 ≤ 3：与全部格位 IoU < 0.5 的检出框数
// 同时把检出框喂给 gridFromYoloBoxes（识别页客户端同款聚行分区），打印分区健康度，
// 并输出叠加可视化 PNG（绿=命中的标定格、橙虚线=漏检格、红=误检框）供目检。
//
// 用法：node scripts/yolo-accept.ts [--image md-screenshot.png] [--model models/yolo/card-cells.onnx]
//       [--out scripts/.cache/yolo-accept-overlay.png]
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import sharp from "sharp";
import { DECK_EDIT_LAYOUT, layoutSlots, SAMPLE_IMAGE, type PixelRect } from "../src/lib/recognize/layout.ts";
import { gridFromYoloBoxes } from "../src/lib/recognize/yolo-grid.ts";
import type { YoloBox } from "../src/lib/recognize/yolo-head.ts";
import { createYoloDetectService } from "../src/server/services/yolo-detect.ts";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const { values } = parseArgs({
  options: {
    image: { type: "string", default: "md-screenshot.png" },
    model: { type: "string", default: "models/yolo/card-cells.onnx" },
    out: { type: "string", default: "scripts/.cache/yolo-accept-overlay.png" },
  },
});

const MATCH_RATIO_MIN = 0.9;
const FALSE_POSITIVE_MAX = 3;
const IOU_THRESHOLD = 0.5;

/** 左上角矩形 IoU（与 yolo-head 的中心点版一致的定义：交 / 并，并 ≤ 0 得 0） */
function rectIou(a: PixelRect, b: PixelRect): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  const intersection = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const union = a.width * a.height + b.width * b.height - intersection;
  return union <= 0 ? 0 : intersection / union;
}

async function main(): Promise<void> {
  const imagePath = resolve(projectRoot, values.image!);
  const modelPath = resolve(projectRoot, values.model!);
  const outPath = resolve(projectRoot, values.out!);
  const image = readFileSync(imagePath);
  const meta = await sharp(image).metadata();
  if (meta.width !== SAMPLE_IMAGE.width || meta.height !== SAMPLE_IMAGE.height) {
    throw new Error(
      `样本尺寸 ${meta.width}×${meta.height} 与标定 ${SAMPLE_IMAGE.width}×${SAMPLE_IMAGE.height} 不符，` +
        "验收基准按标定分辨率写死，请先换样本或缩放",
    );
  }

  const service = createYoloDetectService({ modelPath });
  const started = Date.now();
  const { width, height, boxes } = await service.detect(image);
  const elapsed = Date.now() - started;
  console.log(`[accept] 模型 ${modelPath}`);
  console.log(`[accept] 图像 ${width}×${height}，检出 ${boxes.length} 框，耗时 ${elapsed}ms`);

  // 生产同款客户端分区：确认真实框能走通聚行分区与容量结构
  const detection = gridFromYoloBoxes(boxes);
  console.log(
    `[accept] 分区：主区 ${detection.zones.main.filled}/60 · 额外区 ${detection.zones.extra.filled}/15`,
  );

  const slots = layoutSlots(DECK_EDIT_LAYOUT);
  const matchedSlots = slots.filter((slot) => boxes.some((box) => rectIou(slot.rect, box) >= IOU_THRESHOLD));
  const falsePositives = boxes.filter((box) => slots.every((slot) => rectIou(slot.rect, box) < IOU_THRESHOLD));
  const matchRatio = matchedSlots.length / slots.length;
  const confidences = boxes.map((box) => box.confidence).sort((a, b) => a - b);
  console.log(
    `[accept] 命中 ${matchedSlots.length}/${slots.length}（${(matchRatio * 100).toFixed(1)}%，门槛 ≥ ${MATCH_RATIO_MIN * 100}%）`,
  );
  console.log(`[accept] 误检 ${falsePositives.length}（门槛 ≤ ${FALSE_POSITIVE_MAX}）`);
  if (confidences.length > 0) {
    console.log(
      `[accept] 置信度 min=${confidences[0]!.toFixed(3)} 中位=${confidences[Math.floor(confidences.length / 2)]!.toFixed(3)} max=${confidences[confidences.length - 1]!.toFixed(3)}`,
    );
  }

  // 叠加可视化：绿实线=命中的标定格，橙虚线=漏检格，红实线=误检框
  const missed = new Set(slots.filter((slot) => !matchedSlots.includes(slot)));
  const shapes: string[] = [];
  for (const slot of slots) {
    const missedSlot = missed.has(slot);
    shapes.push(
      `<rect x="${slot.rect.x}" y="${slot.rect.y}" width="${slot.rect.width}" height="${slot.rect.height}" ` +
        `fill="none" stroke="${missedSlot ? "#f97316" : "#22c55e"}" stroke-width="${missedSlot ? 2 : 1.5}"` +
        `${missedSlot ? ' stroke-dasharray="4 3"' : ""}/>`,
    );
  }
  for (const box of falsePositives as YoloBox[]) {
    shapes.push(
      `<rect x="${box.x}" y="${box.y}" width="${box.width}" height="${box.height}" fill="none" stroke="#ef4444" stroke-width="2"/>`,
    );
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${shapes.join("")}</svg>`;
  await sharp(image).composite([{ input: Buffer.from(svg) }]).png().toFile(outPath);
  console.log(`[accept] 叠加图已写出 ${outPath}`);

  const passed = matchRatio >= MATCH_RATIO_MIN && falsePositives.length <= FALSE_POSITIVE_MAX;
  console.log(
    `RESULT ${JSON.stringify({ passed, matchRatio: Number(matchRatio.toFixed(4)), matched: matchedSlots.length, slots: slots.length, falsePositives: falsePositives.length, boxes: boxes.length, main: detection.zones.main.filled, extra: detection.zones.extra.filled, elapsedMs: elapsed, overlay: outPath })}`,
  );
  if (!passed) throw new Error("验收未达标：命中率或误检数超出门槛");
}

await main();
