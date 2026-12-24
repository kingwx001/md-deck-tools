// 3.1 管道测试：解码 → 分格 → 逐格（遮蔽 + 裁剪 + 匹配）→ RecognizedDeck。
// 浏览器 API 不可在 Node 里跑，解码一律走 decode 桩（ImageData 形状的纯数据）；
// 真实链路用真样本 + 真索引 + 真网格检测器，聚合与溢出保护用布局格位的桩检测器钉死坐标。

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";

import sharp from "sharp";

import { PHASH_ALGORITHM, REFERENCE_ARTWORK_CROPS } from "../image/artwork.ts";
import { cellOverlayRect, cellQueryRect, DECK_EDIT_LAYOUT, layoutSlots, type PixelRect } from "./layout.ts";
import { compileIndex, loadMatchIndex, matchCell, resetMatchIndexForTests, type MatchIndex } from "./match.ts";
import { GridDetectError, rgbaToGray709, type DetectedCell, type GridDetection, type GridDetector } from "./grid.ts";
import { recognizeDeck, recognizeDeckWithFallback, RecognizeError, type YoloBoxSource } from "./pipeline.ts";
import { loadSampleImage, loadSampleRgba } from "./sample.ts";
import type { YoloBox } from "./yolo-head.ts";

const ROOT = path.resolve(import.meta.dirname, "../../..");
const CELL_W = 50;
const CELL_H = 78;

// ---- 桩与素材 ----

function fixtureIndex(entries: unknown[]): MatchIndex {
  return compileIndex({
    algorithm: PHASH_ALGORITHM,
    reference: { source: "test", width: 268, height: 391 },
    crops: REFERENCE_ARTWORK_CROPS,
    entries,
  });
}

/** xorshift32 确定性噪声 RGBA（2.2 已标定：噪声格对任何真条目都够不着候选档） */
function noiseImage(width: number, height: number): { data: Uint8ClampedArray; width: number; height: number } {
  const data = new Uint8ClampedArray(width * height * 4);
  let state = 0x20261221 >>> 0;
  const next = (): number => {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state & 255;
  };
  for (let i = 0; i < width * height; i += 1) {
    data[i * 4] = next();
    data[i * 4 + 1] = next();
    data[i * 4 + 2] = next();
    data[i * 4 + 3] = 255;
  }
  return { data, width, height };
}

function fakeCell(zone: "main" | "extra", row: number, column: number, x: number, y: number): DetectedCell {
  return { zone, row, column, rect: { x, y, width: CELL_W, height: CELL_H }, empty: false };
}

/** 桩检测器：直接给出格位（溢出保护 / 进度回调不需要真检测） */
function fakeDetection(cells: DetectedCell[]): GridDetection {
  const filled = (zone: "main" | "extra") => cells.filter((cell) => cell.zone === zone).length;
  return {
    layoutId: "deck-edit",
    zones: {
      main: { zone: "main", columns: 12, rowCount: 5, filled: filled("main") },
      extra: { zone: "extra", columns: 10, rowCount: 2, filled: filled("extra") },
    },
    cells,
    filledCells: cells,
  };
}

/** 布局格位当检测结果的桩：坐标与 layoutSlots 完全一致，供聚合测试钉死切片位置 */
function layoutDetector(): GridDetector {
  return {
    detect: () => {
      const cells = layoutSlots(DECK_EDIT_LAYOUT).map<DetectedCell>((slot) => ({
        zone: slot.zone,
        row: slot.row,
        column: slot.column,
        rect: slot.rect,
        empty: false,
      }));
      return fakeDetection(cells);
    },
  };
}

/** 把 50×78 的格像素画进任意图里的 rect（最近邻缩放，rect 与 50×78 同尺寸时逐像素相等） */
function paintCellInto(
  image: { data: Uint8ClampedArray; width: number },
  cell: Uint8ClampedArray,
  rect: PixelRect,
): void {
  for (let y = 0; y < rect.height; y += 1) {
    const sy = Math.min(CELL_H - 1, Math.floor((y / rect.height) * CELL_H));
    for (let x = 0; x < rect.width; x += 1) {
      const sx = Math.min(CELL_W - 1, Math.floor((x / rect.width) * CELL_W));
      const to = ((rect.y + y) * image.width + rect.x + x) * 4;
      const from = (sy * CELL_W + sx) * 4;
      image.data[to] = cell[from];
      image.data[to + 1] = cell[from + 1];
      image.data[to + 2] = cell[from + 2];
      image.data[to + 3] = 255;
    }
  }
}

// ---- 真索引 / 真样本（模块级缓存，全文件只解码一次） ----

function toBody(bytes: Buffer): Uint8Array<ArrayBuffer> {
  return new Uint8Array(bytes);
}

let cachedIndexBytes: Buffer | undefined;
const fileFetch: typeof fetch = async () => {
  cachedIndexBytes ??= await readFile(path.join(ROOT, "public/data/phash-index.json"));
  return new Response(toBody(cachedIndexBytes), { headers: { "content-type": "application/json" } });
};

let sharedIndex: Promise<MatchIndex> | undefined;
function realIndex(): Promise<MatchIndex> {
  sharedIndex ??= (async () => {
    resetMatchIndexForTests();
    return loadMatchIndex({ fetch: fileFetch });
  })();
  return sharedIndex;
}

let sharedSample: Promise<{ data: Uint8ClampedArray; width: number; height: number }> | undefined;
function sampleImage(): Promise<{ data: Uint8ClampedArray; width: number; height: number }> {
  sharedSample ??= loadSampleRgba();
  return sharedSample;
}

/** MD 框合成格：参考图 R 区（37,88–232,278）缩到 Q 窗 38×37，嵌进 50×78 深色框的 Q 窗位置
 *  （主区 x+8、y+18），叠 UR 金缎带（在 Q 窗之外，只为贴近 MD 构图），整体 JPEG q75。
 *  与 2026-12-24 标定后的匹配链路同构图：matchCell 裁 Q 窗 ↔ 索引条目裁 R 区。 */
async function syntheticCell(imagePath: string): Promise<Uint8ClampedArray> {
  const art = await sharp(imagePath)
    .extract({ left: 37, top: 88, width: 195, height: 190 })
    .resize(38, 37, { fit: "fill", kernel: "lanczos3" })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const frame = new Uint8ClampedArray(CELL_W * CELL_H * 4);
  for (let i = 0; i < CELL_W * CELL_H; i += 1) {
    frame[i * 4] = 40;
    frame[i * 4 + 1] = 40;
    frame[i * 4 + 2] = 40;
    frame[i * 4 + 3] = 255;
  }
  const q = cellQueryRect("main", { x: 0, y: 0, width: CELL_W, height: CELL_H });
  assert.deepEqual(q, { x: 8, y: 18, width: 38, height: 37 });
  for (let y = 0; y < q.height; y += 1) {
    for (let x = 0; x < q.width; x += 1) {
      const to = ((q.y + y) * CELL_W + q.x + x) * 4;
      const from = (y * q.width + x) * 4;
      frame[to] = art.data[from];
      frame[to + 1] = art.data[from + 1];
      frame[to + 2] = art.data[from + 2];
    }
  }
  const ribbon = cellOverlayRect("main", { x: 0, y: 0, width: CELL_W, height: CELL_H }, "ribbon");
  assert.ok(ribbon, "主区应有缎带区");
  for (let y = ribbon.y; y < ribbon.y + ribbon.height; y += 1) {
    for (let x = ribbon.x; x < ribbon.x + ribbon.width; x += 1) {
      const offset = (y * CELL_W + x) * 4;
      frame[offset] = 212;
      frame[offset + 1] = 175;
      frame[offset + 2] = 55;
      frame[offset + 3] = 255;
    }
  }
  const jpeg = await sharp(Buffer.from(frame.buffer, frame.byteOffset, frame.length), {
    raw: { width: CELL_W, height: CELL_H, channels: 4 },
  }).jpeg({ quality: 75 }).toBuffer();
  const { data, info } = await sharp(jpeg).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.equal(info.width, CELL_W);
  assert.equal(info.height, CELL_H);
  return new Uint8ClampedArray(data.buffer, data.byteOffset, data.length);
}

let sharedCell483: Promise<Uint8ClampedArray> | undefined;
function cell483(): Promise<Uint8ClampedArray> {
  const source = path.join(ROOT, "scripts/.cache/cards_small/483.jpg");
  if (!existsSync(source)) return Promise.reject(new Error("missing cards_small cache"));
  sharedCell483 ??= syntheticCell(source);
  return sharedCell483;
}

function progressRecorder(): { calls: { done: number; total: number }[]; onProgress: (done: number, total: number) => void } {
  const calls: { done: number; total: number }[] = [];
  return { calls, onProgress: (done, total) => calls.push({ done, total }) };
}

// ---- 全流程 ----

test("rgbaToGray709 与标定基准 sharp grayscale 在真样本上数值等价（最大差 ≤ 1）", async () => {
  const [rgba, sharpGray] = await Promise.all([loadSampleRgba(), loadSampleImage()]);
  const converted = rgbaToGray709(rgba.data, rgba.width, rgba.height);
  assert.equal(converted.length, sharpGray.gray.length);
  let maxDiff = 0;
  for (let i = 0; i < converted.length; i += 1) {
    maxDiff = Math.max(maxDiff, Math.abs(converted[i] - sharpGray.gray[i]));
  }
  assert.ok(
    maxDiff <= 1,
    `感知灰度应与 sharp grayscale 最大差 ≤1（舍入级），实际 ${maxDiff}——检测阈值全在后者上标定，公式漂移即标定作废`,
  );
});

test("真样本全流程：检出 75 格、逐格出结果、进度回调逐格递增", async () => {
  const image = await sampleImage();
  const blob = new Blob([toBody(Buffer.alloc(1))], { type: "image/png" });
  const progress = progressRecorder();
  let decodedWith: Blob | undefined;

  const deck = await recognizeDeck({
    blob,
    index: await realIndex(),
    decode: async (received) => {
      decodedWith = received;
      return image;
    },
    onProgress: progress.onProgress,
  });

  assert.strictEqual(decodedWith, blob, "decode 桩应收到调用方传入的 blob");
  assert.equal(deck.layoutId, "deck-edit");
  assert.deepEqual({ width: deck.width, height: deck.height }, { width: image.width, height: image.height });
  assert.equal(deck.cells.length, 75, "真样本应检出主 60 + 额外 15 个非空格");
  assert.equal(deck.slots.length, 75, "真样本面板全满：slots（含空槽）应与非空格一致");
  assert.ok(deck.slots.every((slot) => !slot.empty));
  assert.equal(deck.cells.filter((cell) => cell.zone === "main").length, 60);
  assert.equal(deck.cells.filter((cell) => cell.zone === "extra").length, 15);
  for (const cell of deck.cells) {
    assert.ok(
      cell.result.tier === "confirmed" || cell.result.tier === "candidates" || cell.result.tier === "unrecognized",
      `每格应有合法分档，实际 ${JSON.stringify(cell.result)}`,
    );
    assert.ok(Number.isInteger(cell.row) && Number.isInteger(cell.column));
    assert.equal(typeof cell.badgeDetected, "boolean");
  }

  // 进度回调：恰好 75 次、done 1..75 单调、total 恒 75（≥ 格数要求的强形式）
  assert.equal(progress.calls.length, 75);
  progress.calls.forEach((call, i) => {
    assert.deepEqual(call, { done: i + 1, total: 75 });
  });

  // 聚合一致性：确认档张数 = 各区确认格数，counts 求和 = totals
  const confirmedMain = deck.cells.filter((cell) => cell.zone === "main" && cell.result.tier === "confirmed").length;
  const confirmedExtra = deck.cells.filter((cell) => cell.zone === "extra" && cell.result.tier === "confirmed").length;
  assert.equal(deck.totals.main, confirmedMain);
  assert.equal(deck.totals.extra, confirmedExtra);
  assert.equal(
    deck.counts.main.reduce((sum, entry) => sum + entry.count, 0),
    deck.totals.main,
    "counts.main 求和应等于 totals.main",
  );
  assert.equal(
    deck.counts.extra.reduce((sum, entry) => sum + entry.count, 0),
    deck.totals.extra,
    "counts.extra 求和应等于 totals.extra",
  );
  // 链路健全性：切片 / 遮蔽 / 裁剪 / 哈希任一环出错都会让全部格未识别——真样本应确认出多数格。
  // 2026-12-21 标定：平移容差（曼哈顿球 r≤2）+ 缎带金门控 + clean/raw 双变体并集后实测确认 55、
  // 候选 13、未识别 7；阈值取 50 留 5 格余量（残余格是候选档与疑似索引外卡，3.3/4.1 处理）。
  const confirmed = deck.totals.main + deck.totals.extra;
  assert.ok(
    confirmed >= 50,
    `真样本至少应确认 50 张（实际 ${confirmed}，明细 main=${JSON.stringify(deck.counts.main)} extra=${JSON.stringify(deck.counts.extra)}）`,
  );
});

test("合成 483 满编图：75 格全确认、按区聚合成主 60 / 额外 15 张", async (t) => {
  let pixels: Uint8ClampedArray;
  try {
    pixels = await cell483();
  } catch {
    t.skip("需要 scripts/.cache/cards_small 参考图缓存（pnpm data:phash 生成）");
    return;
  }
  const image = noiseImage(719, 802);
  for (const slot of layoutSlots(DECK_EDIT_LAYOUT)) {
    paintCellInto(image, pixels, slot.rect);
  }
  const progress = progressRecorder();

  const deck = await recognizeDeck({
    blob: new Blob([]),
    index: await realIndex(),
    decode: async () => image,
    detector: layoutDetector(),
    onProgress: progress.onProgress,
  });

  assert.equal(deck.cells.length, 75);
  for (const cell of deck.cells) {
    assert.ok(cell.result.tier === "confirmed", `每格都应确认命中 483，实际 ${JSON.stringify(cell.result)}`);
    assert.equal(cell.result.tier === "confirmed" ? cell.result.cardId : -1, 483);
    assert.equal(cell.badgeDetected, false, "合成格没有红色角标");
  }
  assert.deepEqual(deck.counts.main, [{ cardId: 483, count: 60 }]);
  assert.deepEqual(deck.counts.extra, [{ cardId: 483, count: 15 }]);
  assert.deepEqual(deck.totals, { main: 60, extra: 15 });
  assert.equal(progress.calls.length, 75, "进度回调应逐格触发");
});

test("合成异画格（14558128 变体图）：确认到主卡号 14558127 并透传 artId", async (t) => {
  const source = path.join(ROOT, "scripts/.cache/cards_small/14558128.jpg");
  if (!existsSync(source)) {
    t.skip("需要 scripts/.cache/cards_small 变体参考图缓存（pnpm data:phash 生成）");
    return;
  }
  const pixels = await syntheticCell(source);
  const image = noiseImage(719, 802);
  const slots = layoutSlots(DECK_EDIT_LAYOUT);
  const first = slots.find((slot) => slot.zone === "main");
  assert.ok(first, "布局应有主区格位");
  paintCellInto(image, pixels, first.rect);
  const detector: GridDetector = {
    detect: () => fakeDetection([fakeCell(first.zone, first.row, first.column, first.rect.x, first.rect.y)]),
  };

  const deck = await recognizeDeck({
    blob: new Blob([]),
    index: await realIndex(),
    decode: async () => image,
    detector,
  });

  assert.equal(deck.cells.length, 1);
  const result = deck.cells[0].result;
  assert.ok(result.tier === "confirmed", `异画参考图合成格应确认命中，实际 ${JSON.stringify(result)}`);
  assert.equal(result.cardId, 14558127, "确认结果应是主卡号");
  assert.equal(result.artId, 14558128, "确认结果应带变体卡图 id");
});

test("异画格对仅主图条目的索引出未识别：变体条目是异画识别的必要条件", async (t) => {
  const source = path.join(ROOT, "scripts/.cache/cards_small/14558128.jpg");
  if (!existsSync(source)) {
    t.skip("需要 scripts/.cache/cards_small 变体参考图缓存（pnpm data:phash 生成）");
    return;
  }
  const raw = JSON.parse((await readFile(path.join(ROOT, "public/data/phash-index.json"))).toString()) as {
    entries: { id: number; art?: number; kind: "standard" | "pendulum"; hash: string }[];
  };
  const main = raw.entries.find((entry) => entry.id === 14558127 && entry.art === undefined);
  assert.ok(main, "索引应含 14558127 主图条目");
  const pixels = await syntheticCell(source);
  // 只收主图条目：控制组证明异画格不是靠主图条目碰巧确认的
  const index = fixtureIndex([{ id: main.id, kind: main.kind, hash: main.hash }]);
  const result = matchCell(index, "main", pixels, CELL_W, CELL_H);
  assert.equal(
    result.tier,
    "unrecognized",
    `只含主图条目时异画格应未识别（实际 ${JSON.stringify(result)}）——能确认说明主图与异画低频结构无法区分，变体条目模型需重审`,
  );
});

test("进度回调：小桩网格恰好每格一次、done 单调、结果逐格产出", async () => {
  const image = noiseImage(400, 300);
  const cells = [
    fakeCell("main", 0, 0, 10, 10),
    fakeCell("main", 0, 1, 70, 10),
    fakeCell("main", 1, 0, 10, 100),
    fakeCell("extra", 0, 0, 10, 200),
    fakeCell("extra", 0, 1, 70, 200),
  ];
  const progress = progressRecorder();

  const deck = await recognizeDeck({
    blob: new Blob([]),
    index: fixtureIndex([{ id: 9001, kind: "standard", hash: "0000000000000000" }]),
    decode: async () => image,
    detector: { detect: () => fakeDetection(cells) },
    onProgress: progress.onProgress,
  });

  assert.equal(deck.cells.length, 5);
  assert.deepEqual(progress.calls, [
    { done: 1, total: 5 },
    { done: 2, total: 5 },
    { done: 3, total: 5 },
    { done: 4, total: 5 },
    { done: 5, total: 5 },
  ]);
  // 噪声格对全零哈希距离远超未识别线：结果应逐格挂上
  for (const cell of deck.cells) {
    assert.ok(cell.result.tier === "unrecognized", `噪声格应未识别，实际 ${JSON.stringify(cell.result)}`);
    assert.ok(cell.result.bestDistance > 13);
  }
});

// ---- 溢出保护 ----

test("slots 输出全部格位（含空槽）：cells 只含非空格，识别产物带上格位矩形", async () => {
  const cells = [fakeCell("main", 0, 0, 10, 10), fakeCell("main", 0, 1, 70, 10)];
  const emptySlot: DetectedCell = {
    zone: "main",
    row: 0,
    column: 2,
    rect: { x: 130, y: 10, width: CELL_W, height: CELL_H },
    empty: true,
  };
  const detection: GridDetection = { ...fakeDetection([...cells, emptySlot]), filledCells: cells };

  const deck = await recognizeDeck({
    blob: new Blob([]),
    index: fixtureIndex([{ id: 9001, kind: "standard", hash: "0000000000000000" }]),
    decode: async () => noiseImage(400, 300),
    detector: { detect: () => detection },
  });

  assert.equal(deck.cells.length, 2, "cells 只含非空格");
  assert.equal(deck.slots.length, 3, "slots 应含空槽（网格叠加预览画完整网格）");
  assert.deepEqual(deck.slots.map((slot) => slot.empty), [false, false, true]);
  assert.deepEqual(deck.cells[0].rect, { x: 10, y: 10, width: CELL_W, height: CELL_H }, "识别产物带格位矩形");
});

test("非空格总数 > 100：中止且不做任何匹配", async () => {
  const cells: DetectedCell[] = [];
  for (let i = 0; i < 101; i += 1) {
    cells.push(fakeCell("main", Math.floor(i / 12), i % 12, (i % 12) * 60, Math.floor(i / 12) * 90));
  }
  const progress = progressRecorder();

  await assert.rejects(
    () =>
      recognizeDeck({
        blob: new Blob([]),
        index: fixtureIndex([{ id: 9001, kind: "standard", hash: "0000000000000000" }]),
        decode: async () => noiseImage(719, 802),
        detector: { detect: () => fakeDetection(cells) },
        onProgress: progress.onProgress,
      }),
    (error: unknown) => {
      assert.ok(error instanceof RecognizeError, "应抛 RecognizeError");
      assert.equal(error.reason, "too-many-cells");
      assert.match(error.message, /101/);
      return true;
    },
  );
  assert.equal(progress.calls.length, 0, "溢出应在匹配开始前中止");
});

test("区张数非法：主区 > 60 或额外区 > 15 都中止", async () => {
  const main61 = [
    ...Array.from({ length: 61 }, (_, i) => fakeCell("main", Math.floor(i / 12), i % 12, (i % 12) * 60, Math.floor(i / 12) * 90)),
    ...Array.from({ length: 15 }, (_, i) => fakeCell("extra", Math.floor(i / 10), i % 10, (i % 10) * 60, 500 + Math.floor(i / 10) * 90)),
  ];
  const extra16 = [
    ...Array.from({ length: 60 }, (_, i) => fakeCell("main", Math.floor(i / 12), i % 12, (i % 12) * 60, Math.floor(i / 12) * 90)),
    ...Array.from({ length: 16 }, (_, i) => fakeCell("extra", Math.floor(i / 10), i % 10, (i % 10) * 60, 500 + Math.floor(i / 10) * 90)),
  ];
  const progress = progressRecorder();
  const run = (cells: DetectedCell[]) =>
    recognizeDeck({
      blob: new Blob([]),
      index: fixtureIndex([{ id: 9001, kind: "standard", hash: "0000000000000000" }]),
      decode: async () => noiseImage(719, 900),
      detector: { detect: () => fakeDetection(cells) },
      onProgress: progress.onProgress,
    });

  await assert.rejects(() => run(main61), (error: unknown) => {
    assert.ok(error instanceof RecognizeError);
    assert.equal(error.reason, "zone-count-invalid");
    assert.match(error.message, /主/);
    return true;
  });
  await assert.rejects(() => run(extra16), (error: unknown) => {
    assert.ok(error instanceof RecognizeError);
    assert.equal(error.reason, "zone-count-invalid");
    assert.match(error.message, /额外/);
    return true;
  });
  assert.equal(progress.calls.length, 0, "区张数非法应在匹配开始前中止");
});

// ---- 失败映射 ----

test("解码失败：decode 桩拒绝 → decode-failed", async () => {
  await assert.rejects(
    () =>
      recognizeDeck({
        blob: new Blob([]),
        decode: async () => {
          throw new Error("not an image");
        },
      }),
    (error: unknown) => {
      assert.ok(error instanceof RecognizeError);
      assert.equal(error.reason, "decode-failed");
      assert.match(error.message, /解码失败/);
      return true;
    },
  );
});

test("网格失败：GridDetectError 包装成 RecognizeError，原因与文案原样透传", async () => {
  const detector: GridDetector = {
    detect: () => {
      throw new GridDetectError("unknown-layout", "13 列对不上任何已知布局");
    },
  };
  await assert.rejects(
    () =>
      recognizeDeck({
        blob: new Blob([]),
        decode: async () => noiseImage(719, 802),
        detector,
      }),
    (error: unknown) => {
      assert.ok(error instanceof RecognizeError, "应包装成 RecognizeError");
      assert.equal(error.reason, "unknown-layout");
      assert.equal(error.message, "13 列对不上任何已知布局");
      return true;
    },
  );
});

// ---- yolo 引擎与失败回退 ----

/** 按 DECK_EDIT_LAYOUT 给出前 mainCount + extraCount 张卡的检出框（服务端原图坐标系，scale 为相对标定样本的倍数） */
function layoutBoxes(mainCount: number, extraCount: number, scale = 1): YoloBox[] {
  const boxes: YoloBox[] = [];
  const emit = (zone: "main" | "extra", count: number) => {
    const geometry = DECK_EDIT_LAYOUT.zones[zone];
    for (let i = 0; i < count; i += 1) {
      const row = Math.floor(i / geometry.columns);
      const column = i % geometry.columns;
      boxes.push({
        x: (geometry.origin.x + column * geometry.pitch.x) * scale,
        y: (geometry.origin.y + row * geometry.pitch.y) * scale,
        width: geometry.cell.width * scale,
        height: geometry.cell.height * scale,
        confidence: 0.9,
      });
    }
  };
  emit("main", mainCount);
  emit("extra", extraCount);
  return boxes;
}

function yoloStub(boxes: YoloBox[], width = 719, height = 802): YoloBoxSource {
  return async () => ({ ok: true, width, height, boxes });
}

/** 投影检测器不该被碰：碰了就炸 */
const forbiddenDetector: GridDetector = {
  detect: () => {
    throw new Error("yolo 引擎不应调用投影检测器");
  },
};

test("yolo 引擎：检出框聚行分区成同构网格，layoutId 为 yolo，逐格匹配与进度照常", async () => {
  const progress = progressRecorder();
  const deck = await recognizeDeck({
    blob: new Blob([]),
    index: fixtureIndex([{ id: 9001, kind: "standard", hash: "0000000000000000" }]),
    decode: async () => noiseImage(719, 802),
    engine: "yolo",
    yolo: yoloStub(layoutBoxes(3, 2)),
    detector: forbiddenDetector,
    onProgress: progress.onProgress,
  });

  assert.equal(deck.layoutId, "yolo");
  assert.deepEqual(
    deck.cells.map((cell) => [cell.zone, cell.row, cell.column]),
    [
      ["main", 0, 0],
      ["main", 0, 1],
      ["main", 0, 2],
      ["extra", 0, 0],
      ["extra", 0, 1],
    ],
  );
  assert.deepEqual(deck.cells[0].rect, { x: 72, y: 106, width: 50, height: 78 }, "检出框取整成格位矩形");
  assert.deepEqual(deck.cells[3].rect, { x: 71, y: 581, width: 53, height: 77 });
  assert.equal(deck.slots.length, 5, "yolo 没有空槽：slots 与 cells 一一对应");
  assert.ok(deck.cells.every((cell) => cell.result.tier === "unrecognized"), "噪声格照常走匹配、落未识别");
  assert.equal(progress.calls.length, 5);
});

test("yolo 引擎：服务端坐标与解码图尺寸不同时按宽高各自的缩放比映射", async () => {
  const deck = await recognizeDeck({
    blob: new Blob([]),
    index: fixtureIndex([{ id: 9001, kind: "standard", hash: "0000000000000000" }]),
    decode: async () => noiseImage(719, 802),
    engine: "yolo",
    // 服务端按原图 1438×1604（2×）回坐标，解码图是 719×802
    yolo: yoloStub(layoutBoxes(3, 2, 2), 1438, 1604),
    detector: forbiddenDetector,
  });
  assert.deepEqual(
    deck.cells.map((cell) => [cell.zone, cell.row, cell.column]),
    [
      ["main", 0, 0],
      ["main", 0, 1],
      ["main", 0, 2],
      ["extra", 0, 0],
      ["extra", 0, 1],
    ],
  );
  assert.deepEqual(deck.cells[0].rect, { x: 72, y: 106, width: 50, height: 78 });
});

test("yolo 服务不可用：ok:false / 抛错 / 尺寸非法 → yolo-unavailable，且不做匹配", async () => {
  const progress = progressRecorder();
  const sources: YoloBoxSource[] = [
    async () => ({ ok: false }),
    async () => {
      throw new Error("ECONNREFUSED");
    },
    async () => ({ ok: true, width: 0, height: 802, boxes: [] }),
    async () => ({ ok: true, width: Number.NaN, height: 802, boxes: [] }),
  ];
  for (const yolo of sources) {
    await assert.rejects(
      () =>
        recognizeDeck({
          blob: new Blob([]),
          index: fixtureIndex([{ id: 9001, kind: "standard", hash: "0000000000000000" }]),
          decode: async () => noiseImage(719, 802),
          engine: "yolo",
          yolo,
          detector: forbiddenDetector,
          onProgress: progress.onProgress,
        }),
      (error: unknown) => {
        assert.ok(error instanceof RecognizeError);
        assert.equal(error.reason, "yolo-unavailable");
        return true;
      },
    );
  }
  assert.equal(progress.calls.length, 0);
});

test("yolo 检出结果照样过既有防护：零检出 no-row-bands、主区超 60 zone-count-invalid", async () => {
  const run = (boxes: YoloBox[]) =>
    recognizeDeck({
      blob: new Blob([]),
      index: fixtureIndex([{ id: 9001, kind: "standard", hash: "0000000000000000" }]),
      decode: async () => noiseImage(719, 802),
      engine: "yolo",
      yolo: yoloStub(boxes),
      detector: forbiddenDetector,
    });

  await assert.rejects(() => run([]), (error: unknown) => {
    assert.ok(error instanceof RecognizeError);
    assert.equal(error.reason, "no-row-bands");
    return true;
  });
  // 61 张全挤在主区行距里（没有区间隔带）→ 全归主区 → 超容量
  await assert.rejects(() => run(layoutBoxes(61, 0)), (error: unknown) => {
    assert.ok(error instanceof RecognizeError);
    assert.equal(error.reason, "zone-count-invalid");
    assert.match(error.message, /主/);
    return true;
  });
});

test("带回退入口：yolo 失败自动改用投影法重试一次并标注 fallback", async () => {
  const cells = [fakeCell("main", 0, 0, 10, 10), fakeCell("main", 0, 1, 70, 10)];
  const result = await recognizeDeckWithFallback({
    blob: new Blob([]),
    index: fixtureIndex([{ id: 9001, kind: "standard", hash: "0000000000000000" }]),
    decode: async () => noiseImage(400, 300),
    engine: "yolo",
    yolo: async () => ({ ok: false }),
    detector: { detect: () => fakeDetection(cells) },
  });
  assert.equal(result.fallback, "projection");
  assert.equal(result.deck.layoutId, "deck-edit");
  assert.equal(result.deck.cells.length, 2);
});

test("带回退入口：yolo 成功不回退；解码失败、投影引擎失败都不回退", async () => {
  const success = await recognizeDeckWithFallback({
    blob: new Blob([]),
    index: fixtureIndex([{ id: 9001, kind: "standard", hash: "0000000000000000" }]),
    decode: async () => noiseImage(719, 802),
    engine: "yolo",
    yolo: yoloStub(layoutBoxes(2, 0)),
    detector: forbiddenDetector,
  });
  assert.equal(success.fallback, null);
  assert.equal(success.deck.layoutId, "yolo");

  // 解码失败与引擎无关：不回退（回退也只能再失败一次）
  await assert.rejects(
    () =>
      recognizeDeckWithFallback({
        blob: new Blob([]),
        decode: async () => {
          throw new Error("not an image");
        },
        engine: "yolo",
        yolo: async () => ({ ok: false }),
        detector: { detect: () => fakeDetection([]) },
      }),
    (error: unknown) => {
      assert.ok(error instanceof RecognizeError);
      assert.equal(error.reason, "decode-failed");
      return true;
    },
  );

  // 投影引擎自己的失败原样抛出
  await assert.rejects(
    () =>
      recognizeDeckWithFallback({
        blob: new Blob([]),
        index: fixtureIndex([{ id: 9001, kind: "standard", hash: "0000000000000000" }]),
        decode: async () => noiseImage(719, 802),
        engine: "projection",
        detector: {
          detect: () => {
            throw new GridDetectError("no-zone-separator", "找不到分区带");
          },
        },
      }),
    (error: unknown) => {
      assert.ok(error instanceof RecognizeError);
      assert.equal(error.reason, "no-zone-separator");
      return true;
    },
  );
});

test("带回退入口：回退后投影法也失败时，抛的是投影法的错误", async () => {
  await assert.rejects(
    () =>
      recognizeDeckWithFallback({
        blob: new Blob([]),
        index: fixtureIndex([{ id: 9001, kind: "standard", hash: "0000000000000000" }]),
        decode: async () => noiseImage(719, 802),
        engine: "yolo",
        yolo: async () => ({ ok: false }),
        detector: {
          detect: () => {
            throw new GridDetectError("no-row-bands", "投影法也找不到行带");
          },
        },
      }),
    (error: unknown) => {
      assert.ok(error instanceof RecognizeError);
      assert.equal(error.reason, "no-row-bands");
      assert.equal(error.message, "投影法也找不到行带");
      return true;
    },
  );
});
