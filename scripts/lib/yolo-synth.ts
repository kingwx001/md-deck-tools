// 合成训练数据核心：把缓存卡图合成进标定面板布局，产出 YOLO 图像与 label。
//
// 设计动机：没有现成卡格检测模型；面板几何已标定（layout.ts）、缓存里有 29k 张真实卡图
// （scripts/.cache/cards_small），合成渲染 + 增广即可产出无限带精确 label 的训练集——
// label 由构造坐标写出，零标注成本、零标注误差。
//
// 分两层：planImage() 纯函数决定每张图的全部随机选择与矩形（可单测、种子可复现）；
// renderImage() 只负责拿 plan 驱动 sharp 合成像素（冒烟测试覆盖）。
// 域名贴近真实截图：深色 UI 底 + 空槽 + 真实卡图 cover 合成 + 角标/缎带/名条干扰
// （比例取 layout.ts 的 OVERLAYS）+ 缩放/留白/亮度/模糊/JPEG 增广。
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import sharp from "sharp";
import { DECK_EDIT_LAYOUT, zoneSlots, type DeckLayout, type LayoutId, type PixelRect } from "../../src/lib/recognize/layout.ts";

/** mulberry32：32 位种子 PRNG，同种子序列完全可复现（数据集再生成逐字节一致） */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 「查看卡组」布局的合成几何：真实格距未标定（layout.ts 注释），按编辑布局同比例推测。
 * label 按构造生成，几何只需视觉可信（10 列、格约 52×78、pitch 64）。 */
export const SYNTH_VIEW_LAYOUT: DeckLayout = {
  id: "deck-view",
  zones: {
    main: {
      zone: "main",
      columns: 10,
      capacity: 60,
      origin: { x: 45.5, y: 106 },
      pitch: { x: 64, y: 87 },
      cell: { width: 52, height: 78 },
    },
    extra: {
      zone: "extra",
      columns: 10,
      capacity: 15,
      origin: { x: 45.5, y: 581 },
      pitch: { x: 64, y: 90 },
      cell: { width: 52, height: 77 },
    },
  },
};

/** 合成面板的基板布局（编辑布局直接用标定值） */
export const SYNTH_LAYOUTS: ReadonlyArray<{ id: "deck-edit" | "deck-view"; layout: DeckLayout }> = [
  { id: "deck-edit", layout: DECK_EDIT_LAYOUT },
  { id: "deck-view", layout: SYNTH_VIEW_LAYOUT },
];

/** 一张图的干扰配置（全部按 OVERLAYS 比例落位） */
export type SlotOverlays = {
  /** 左上角持有数角标（红色圆 + 数字） */
  badge: number | null;
  /** 右上角金色稀有度缎带 */
  ribbon: boolean;
  /** 额外区顶部卡名条（英文伪名，避免容器缺 CJK 字体出豆腐块） */
  nameLabel: string | null;
};

/** 一个格位的最终渲染计划（最终图像坐标系） */
export type SlotPlan = {
  rect: PixelRect;
  filled: boolean;
  cardFile: string | null;
  overlays: SlotOverlays;
};

/** 单张图的完整计划：像素与随机选择全部定死，renderImage 不再做决策 */
export type ImagePlan = {
  layoutId: LayoutId;
  width: number;
  height: number;
  scale: number;
  margins: { top: number; right: number; bottom: number; left: number };
  backgroundSeed: number;
  slots: SlotPlan[];
  /** YOLO label：类别固定 0（card），归一化 cx cy w h */
  labels: Array<{ cx: number; cy: number; w: number; h: number }>;
  jpegQuality: number;
  blur: number;
  brightness: number;
  saturation: number;
};

const PANEL_PAD = 8;

function layoutBounds(layout: DeckLayout): { minX: number; minY: number; maxX: number; maxY: number } {
  const slots = [...zoneSlots(layout.zones.main), ...zoneSlots(layout.zones.extra)];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const slot of slots) {
    minX = Math.min(minX, slot.rect.x);
    minY = Math.min(minY, slot.rect.y);
    maxX = Math.max(maxX, slot.rect.x + slot.rect.width);
    maxY = Math.max(maxY, slot.rect.y + slot.rect.height);
  }
  return { minX, minY, maxX, maxY };
}

const NAME_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ";

function randomName(rng: () => number): string {
  const length = 3 + Math.floor(rng() * 6);
  let name = "";
  for (let i = 0; i < length; i += 1) {
    name += NAME_LETTERS[Math.floor(rng() * NAME_LETTERS.length)];
  }
  return name;
}

export interface SynthSpec {
  /** 图像序号：参与种子派生，同 (seed, index) 完全可复现 */
  index: number;
  seed: number;
  layout: DeckLayout;
  /** 候选卡图绝对路径（会从其中随机抽取） */
  cardFiles: string[];
}

/** 决定一张图的全部内容：几何缩放、留白、填卡、干扰、增广参数与 label（纯函数，可测） */
export function planImage(spec: SynthSpec): ImagePlan {
  const rng = mulberry32((spec.seed ^ Math.imul(spec.index + 1, 0x9e3779b9)) >>> 0);
  const scale = 0.75 + rng() * 0.6;
  const margins = {
    top: Math.floor(rng() * 61),
    right: Math.floor(rng() * 61),
    bottom: Math.floor(rng() * 61),
    left: Math.floor(rng() * 61),
  };
  const bounds = layoutBounds(spec.layout);
  const width = Math.round((bounds.maxX + PANEL_PAD) * scale) + margins.left + margins.right;
  const height = Math.round((bounds.maxY + PANEL_PAD) * scale) + margins.top + margins.bottom;
  const backgroundSeed = Math.floor(rng() * 0xffffffff);

  // 填卡数：主区 0–60、额外区 0–15 均匀随机；MD 行优先紧凑排列，用前缀填充；
  // 约 3% 整面板留空（全零 label 的难例），其余保证至少 1 张卡
  let mainCount = Math.floor(rng() * (spec.layout.zones.main.capacity + 1));
  const extraCount = Math.floor(rng() * (spec.layout.zones.extra.capacity + 1));
  if (mainCount === 0 && extraCount === 0) {
    if (rng() < 0.03) {
      mainCount = 0;
    } else {
      mainCount = 1 + Math.floor(rng() * 5);
    }
  }

  const slots: SlotPlan[] = [];
  const labels: ImagePlan["labels"] = [];
  const zonePlans: Array<{ zone: "main" | "extra"; count: number }> = [
    { zone: "main", count: mainCount },
    { zone: "extra", count: extraCount },
  ];
  for (const { zone, count } of zonePlans) {
    const zoneSlotsList = zoneSlots(spec.layout.zones[zone]);
    for (const slot of zoneSlotsList) {
      const filled = slot.index < count;
      const rect: PixelRect = {
        x: margins.left + Math.round(slot.rect.x * scale),
        y: margins.top + Math.round(slot.rect.y * scale),
        width: Math.round(slot.rect.width * scale),
        height: Math.round(slot.rect.height * scale),
      };
      const overlays: SlotOverlays = filled
        ? {
            badge: rng() < 0.85 ? 1 + Math.floor(rng() * 3) : null,
            ribbon: rng() < 0.4,
            nameLabel: zone === "extra" && rng() < 0.9 ? randomName(rng) : null,
          }
        : { badge: null, ribbon: false, nameLabel: null };
      slots.push({ rect, filled, cardFile: filled ? spec.cardFiles[Math.floor(rng() * spec.cardFiles.length)] : null, overlays });
      if (filled) {
        labels.push({
          cx: (rect.x + rect.width / 2) / width,
          cy: (rect.y + rect.height / 2) / height,
          w: rect.width / width,
          h: rect.height / height,
        });
      }
    }
  }

  return {
    layoutId: spec.layout.id,
    width,
    height,
    scale,
    margins,
    backgroundSeed,
    slots,
    labels,
    jpegQuality: 55 + Math.floor(rng() * 38),
    blur: rng() < 0.5 ? rng() * 0.8 : 0,
    brightness: 0.85 + rng() * 0.3,
    saturation: 0.85 + rng() * 0.3,
  };
}

function escapeXml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** 面板底 SVG：深色面板板 + 全部格位的空槽圆角矩形（卡图 composite 在上层盖住已填槽） */
function plateSvg(plan: ImagePlan): string {
  const filledRects = plan.slots.filter((s) => s.filled).map((s) => s.rect);
  const minX = Math.min(...filledRects.map((r) => r.x), ...plan.slots.map((s) => s.rect.x)) - PANEL_PAD;
  const minY = Math.min(...plan.slots.map((s) => s.rect.y)) - PANEL_PAD;
  const maxX = Math.max(...plan.slots.map((s) => s.rect.x + s.rect.width)) + PANEL_PAD;
  const maxY = Math.max(...plan.slots.map((s) => s.rect.y + s.rect.height)) + PANEL_PAD;
  const slots = plan.slots
    .map(
      (slot) =>
        `<rect x="${slot.rect.x}" y="${slot.rect.y}" width="${slot.rect.width}" height="${slot.rect.height}" ` +
        `rx="${Math.max(2, Math.round(3 * plan.scale))}" fill="#20242c" stroke="#2c313b" stroke-width="1"/>`,
    )
    .join("");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${plan.width}" height="${plan.height}">` +
    `<rect x="${minX}" y="${minY}" width="${maxX - minX}" height="${maxY - minY}" rx="${Math.round(6 * plan.scale)}" fill="#171a20"/>` +
    slots +
    `</svg>`
  );
}

/** 干扰层 SVG：角标 / 缎带 / 名条，比例按 layout.ts OVERLAYS（badge 0.36×0.24、ribbon 0.58→1 × 0.16、名条 0.52×0.14） */
function overlaySvg(plan: ImagePlan): string {
  const parts: string[] = [];
  for (const slot of plan.slots) {
    if (!slot.filled) continue;
    const { x, y, width, height } = slot.rect;
    const { badge, ribbon, nameLabel } = slot.overlays;
    if (badge !== null) {
      const r = Math.round(width * 0.11);
      const cx = x + r + 1;
      const cy = y + r + 1;
      const fontSize = Math.max(6, Math.round(r * 1.2));
      parts.push(
        `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#b3261e" stroke="#e8e6e3" stroke-width="1"/>` +
          `<text x="${cx}" y="${cy + fontSize * 0.36}" font-size="${fontSize}" font-weight="bold" fill="#ffffff" ` +
          `font-family="sans-serif" text-anchor="middle">${badge}</text>`,
      );
    }
    if (ribbon) {
      const left = x + Math.round(width * 0.58);
      const bandH = Math.round(height * 0.16);
      parts.push(
        `<rect x="${left}" y="${y}" width="${x + width - left}" height="${bandH}" fill="#c9a227" opacity="0.92"/>` +
          `<rect x="${left}" y="${y + bandH - 1}" width="${x + width - left}" height="1" fill="#f5e08c"/>`,
      );
    }
    if (nameLabel !== null) {
      const bandH = Math.round(height * 0.14);
      const fontSize = Math.max(5, Math.round(bandH * 0.72));
      parts.push(
        `<rect x="${x}" y="${y}" width="${Math.round(width * 0.52)}" height="${bandH}" fill="#0d0f13" opacity="0.85"/>` +
          `<text x="${x + 2}" y="${y + bandH - 2}" font-size="${fontSize}" fill="#e8e6e3" font-family="sans-serif">` +
          `${escapeXml(nameLabel)}</text>`,
      );
    }
  }
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${plan.width}" height="${plan.height}">` + parts.join("") + `</svg>`
  );
}

/** 全图低分辨率噪点底纹（放大后有颗粒感，打破合成图的「过分干净」） */
async function noiseLayer(plan: ImagePlan): Promise<Buffer> {
  const rng = mulberry32(plan.backgroundSeed);
  const w = Math.max(1, Math.floor(plan.width / 3));
  const h = Math.max(1, Math.floor(plan.height / 3));
  const pixels = Buffer.alloc(w * h * 3);
  for (let i = 0; i < w * h; i += 1) {
    const n = Math.round((rng() + rng() + rng() - 1.5) * 14);
    pixels[i * 3] = Math.max(0, Math.min(255, 18 + n));
    pixels[i * 3 + 1] = Math.max(0, Math.min(255, 20 + n));
    pixels[i * 3 + 2] = Math.max(0, Math.min(255, 26 + n));
  }
  return sharp(pixels, { raw: { width: w, height: h, channels: 3 } })
    .resize(plan.width, plan.height)
    .png()
    .toBuffer();
}

/** 按计划合成一张图并写出图像 + label（outBase 不带扩展名，产出 .jpg 与 .txt） */
export async function renderImage(plan: ImagePlan, outBase: string): Promise<void> {
  const cardInputs = await Promise.all(
    plan.slots
      .filter((slot) => slot.filled && slot.cardFile !== null)
      .map(async (slot) => {
        const buffer = await sharp(slot.cardFile as string)
          .resize(slot.rect.width, slot.rect.height, { fit: "cover" })
          .toBuffer();
        return { input: buffer, left: slot.rect.x, top: slot.rect.y };
      }),
  );
  const noise = await noiseLayer(plan);
  await sharp({ create: { width: plan.width, height: plan.height, channels: 3, background: { r: 14, g: 16, b: 21 } } })
    .composite([
      { input: noise, blend: "over" },
      { input: Buffer.from(plateSvg(plan)), blend: "over" },
      ...cardInputs,
      { input: Buffer.from(overlaySvg(plan)), blend: "over" },
    ])
    .modulate({ brightness: plan.brightness, saturation: plan.saturation })
    // sharp 的 blur sigma 下限 0.3，更小的值按关闭处理
    .blur(plan.blur >= 0.3 ? plan.blur : false)
    .jpeg({ quality: plan.jpegQuality })
    .toFile(`${outBase}.jpg`);
  const labelText = plan.labels
    .map((label) => `0 ${label.cx.toFixed(6)} ${label.cy.toFixed(6)} ${label.w.toFixed(6)} ${label.h.toFixed(6)}`)
    .join("\n");
  await writeFile(`${outBase}.txt`, labelText === "" ? "" : `${labelText}\n`, "utf8");
}

/** 列出缓存卡图目录里的全部 .jpg 绝对路径（空目录抛错，避免产出无卡图数据集） */
export async function listCardFiles(cacheDir: string): Promise<string[]> {
  const entries = await readdir(cacheDir);
  const files = entries.filter((name) => name.toLowerCase().endsWith(".jpg")).map((name) => join(cacheDir, name));
  if (files.length === 0) {
    throw new Error(`卡图缓存目录 ${cacheDir} 为空：先运行 pnpm data:phash 抓取 cards_small`);
  }
  return files.sort();
}

export interface GenerateOptions {
  count: number;
  seed: number;
  cacheDir: string;
  outDir: string;
  /** 每 N 张取 1 张进 val（其余 train），默认 10 */
  valEvery?: number;
  concurrency?: number;
}

const DEFAULT_VAL_EVERY = 10;
const DEFAULT_CONCURRENCY = 4;

/** 生成完整数据集：train/val 图像 + label + dataset.yaml（ultralytics 训练用） */
export async function generateDataset(options: GenerateOptions): Promise<{ train: number; val: number }> {
  const cardFiles = await listCardFiles(options.cacheDir);
  const valEvery = options.valEvery ?? DEFAULT_VAL_EVERY;
  const concurrency = options.concurrency ?? DEFAULT_CONCURRENCY;
  // 写进 yaml 的 path 取绝对路径：ultralytics 会把相对 path 拼到它自己的 datasets 目录下，而不是 yaml 所在目录
  const outDir = resolve(options.outDir);
  await mkdir(join(outDir, "train"), { recursive: true });
  await mkdir(join(outDir, "val"), { recursive: true });

  let train = 0;
  let val = 0;
  let next = 0;
  async function worker(): Promise<void> {
    while (next < options.count) {
      const index = next;
      next += 1;
      const layoutPick = SYNTH_LAYOUTS[index % SYNTH_LAYOUTS.length];
      const plan = planImage({ index, seed: options.seed, layout: layoutPick.layout, cardFiles });
      const split = index % valEvery === valEvery - 1 ? "val" : "train";
      const outBase = join(outDir, split, `img_${String(index).padStart(6, "0")}`);
      await renderImage(plan, outBase);
      if (split === "val") val += 1;
      else train += 1;
      if ((index + 1) % 50 === 0) {
        process.stdout.write(`  已渲染 ${index + 1}/${options.count}\n`);
      }
    }
  }
  await Promise.all(Array.from({ length: concurrency }, () => worker()));

  const yaml =
    `# 合成卡组面板数据集（scripts/lib/yolo-synth.ts 生成，seed=${options.seed}）\n` +
    `path: ${outDir}\ntrain: train\nval: val\n\nnc: 1\nnames: [card]\n`;
  await writeFile(join(outDir, "dataset.yaml"), yaml, "utf8");
  return { train, val };
}
