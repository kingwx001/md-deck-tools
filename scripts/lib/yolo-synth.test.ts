// 合成数据核心测试：种子复现、label 归一化、格位几何、渲染冒烟（自建迷你卡图缓存，不依赖 29k 真图）
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import sharp from "sharp";
import {
  generateDataset,
  listCardFiles,
  mulberry32,
  planImage,
  renderImage,
  SYNTH_LAYOUTS,
} from "./yolo-synth.ts";

const CARD_FILES = ["/fake/a.jpg", "/fake/b.jpg", "/fake/c.jpg"];

function specFor(index: number, seed = 42) {
  return { index, seed, layout: SYNTH_LAYOUTS[index % SYNTH_LAYOUTS.length].layout, cardFiles: CARD_FILES };
}

test("mulberry32 同种子序列一致，异种子不同", () => {
  const a = mulberry32(7);
  const b = mulberry32(7);
  const c = mulberry32(8);
  const seqA = [a(), a(), a()];
  const seqB = [b(), b(), b()];
  const seqC = [c(), c(), c()];
  assert.deepEqual(seqA, seqB);
  assert.notDeepEqual(seqA, seqC);
  for (const v of [...seqA, ...seqC]) {
    assert.ok(v >= 0 && v < 1);
  }
});

test("planImage 同 (seed, index) 完全可复现", () => {
  const p1 = planImage(specFor(3));
  const p2 = planImage(specFor(3));
  const p3 = planImage(specFor(4));
  assert.deepEqual(p1, p2);
  assert.notDeepEqual(p1, p3);
});

test("label 归一化且在 (0,1) 内，数量等于填卡数，格位都在画布内", () => {
  for (let index = 0; index < 20; index += 1) {
    const plan = planImage(specFor(index));
    const filled = plan.slots.filter((slot) => slot.filled);
    assert.equal(plan.labels.length, filled.length);
    for (const label of plan.labels) {
      assert.ok(label.cx > 0 && label.cx < 1, `cx=${label.cx}`);
      assert.ok(label.cy > 0 && label.cy < 1, `cy=${label.cy}`);
      assert.ok(label.w > 0 && label.w < 1);
      assert.ok(label.h > 0 && label.h < 1);
      assert.ok(label.cx + label.w / 2 <= 1.000001);
      assert.ok(label.cy + label.h / 2 <= 1.000001);
    }
    for (const slot of plan.slots) {
      assert.ok(slot.rect.x >= 0 && slot.rect.y >= 0);
      assert.ok(slot.rect.x + slot.rect.width <= plan.width);
      assert.ok(slot.rect.y + slot.rect.height <= plan.height);
    }
    assert.ok(plan.jpegQuality >= 55 && plan.jpegQuality <= 92);
  }
});

test("填卡是行优先前缀（与 MD 紧凑排列一致），空格不带卡图与干扰", () => {
  // planImage 按 zonePlans 顺序推 slot：前 capacity(main)=60 个是主区，其后 15 个是额外区
  for (let index = 0; index < 12; index += 1) {
    const plan = planImage(specFor(index));
    const segments: Array<{ slots: Array<{ filled: boolean; cardFile: string | null; overlays: { badge: number | null; ribbon: boolean; nameLabel: string | null } }> }> = [
      { slots: plan.slots.slice(0, 60) },
      { slots: plan.slots.slice(60, 75) },
    ];
    for (const segment of segments) {
      const filledFlags = segment.slots.map((slot) => slot.filled);
      const firstEmpty = filledFlags.indexOf(false);
      if (firstEmpty >= 0) {
        assert.ok(filledFlags.slice(firstEmpty).every((f) => !f), `index=${index} 填卡出现空洞`);
      }
      for (const slot of segment.slots) {
        if (!slot.filled) {
          assert.equal(slot.cardFile, null);
          assert.equal(slot.overlays.badge, null);
          assert.equal(slot.overlays.ribbon, false);
          assert.equal(slot.overlays.nameLabel, null);
        }
      }
    }
  }
});

test("同布局格位矩形互不重叠", () => {
  const plan = planImage(specFor(0));
  const rects = plan.slots.map((slot) => slot.rect);
  for (let i = 0; i < rects.length; i += 1) {
    for (let j = i + 1; j < rects.length; j += 1) {
      const a = rects[i];
      const b = rects[j];
      const overlap = a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
      assert.equal(overlap, false, `格位 ${i} 与 ${j} 重叠`);
    }
  }
});

test("listCardFiles 空目录抛错", async () => {
  const dir = await mkdtemp(join(tmpdir(), "yolo-synth-"));
  try {
    await assert.rejects(() => listCardFiles(dir), /为空/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("renderImage 冒烟：产出 JPG 与 label，label 行数=填卡数", async () => {
  const dir = await mkdtemp(join(tmpdir(), "yolo-synth-"));
  try {
    const cacheDir = join(dir, "cards");
    const { mkdir } = await import("node:fs/promises");
    await mkdir(cacheDir, { recursive: true });
    // 自建 4 张纯色“卡图”，不依赖真缓存
    for (let i = 0; i < 4; i += 1) {
      await sharp({ create: { width: 49, height: 72, channels: 3, background: { r: 30 + i * 50, g: 60, b: 120 } } })
        .jpeg()
        .toFile(join(cacheDir, `card_${i}.jpg`));
    }
    const cardFiles = await listCardFiles(cacheDir);
    assert.equal(cardFiles.length, 4);

    const plan = planImage({ index: 0, seed: 9, layout: SYNTH_LAYOUTS[0].layout, cardFiles });
    const outBase = join(dir, "img_000000");
    await renderImage(plan, outBase);

    const [jpg, labelText] = await Promise.all([
      readFile(`${outBase}.jpg`),
      readFile(`${outBase}.txt`, "utf8"),
    ]);
    assert.ok(jpg.length > 500);
    assert.equal(jpg[0], 0xff, "JPG 魔数");
    const lines = labelText.trim() === "" ? [] : labelText.trim().split("\n");
    assert.equal(lines.length, plan.labels.length);
    for (const line of lines) {
      const fields = line.split(" ");
      assert.equal(fields.length, 5);
      assert.equal(fields[0], "0");
      for (const value of fields.slice(1)) {
        const n = Number(value);
        assert.ok(Number.isFinite(n) && n > 0 && n < 1);
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("generateDataset 切分与文件成对", async () => {
  const dir = await mkdtemp(join(tmpdir(), "yolo-synth-"));
  try {
    const cacheDir = join(dir, "cards");
    const outDir = join(dir, "dataset");
    const { mkdir } = await import("node:fs/promises");
    await mkdir(cacheDir, { recursive: true });
    for (let i = 0; i < 2; i += 1) {
      await sharp({ create: { width: 40, height: 60, channels: 3, background: { r: 90, g: 40, b: 20 } } })
        .jpeg()
        .toFile(join(cacheDir, `c${i}.jpg`));
    }
    const result = await generateDataset({ count: 11, seed: 5, cacheDir, outDir, concurrency: 2 });
    assert.equal(result.train, 10);
    assert.equal(result.val, 1);
    for (let i = 0; i < 11; i += 1) {
      const split = i % 10 === 9 ? "val" : "train";
      const base = join(outDir, split, `img_${String(i).padStart(6, "0")}`);
      assert.ok((await stat(`${base}.jpg`)).size > 0, `${base}.jpg 存在`);
      await readFile(`${base}.txt`, "utf8");
    }
    const yaml = await readFile(join(outDir, "dataset.yaml"), "utf8");
    assert.match(yaml, /nc: 1/);
    // path 必须是绝对路径（ultralytics 不按 yaml 所在目录解析相对 path）
    assert.ok(yaml.includes(`path: ${outDir}\n`), yaml);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
