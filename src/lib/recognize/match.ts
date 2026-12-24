// 单格匹配：格像素经标准 / 灵摆两套插图裁剪各算 pHash，与真索引做暴力近邻，按距离分档输出。
//
// 索引加载用懒加载单例 + 注入式 fetch，与 src/lib/catalog/load.ts 同一模式（并发去重、失败不缓存可重试）。
// 任务初稿写的是「动态 import JSON」，落地改为 fetch：public/data/phash-index.json 在 tsconfig include 之外，
// 字面路径动态 import 被 TS2307 拒绝（收进 include 则 883KB JSON 的字面量类型进类型检查，产物还会 bundle/public 两份）；
// 走静态资源请求与 cards.json 一致，且 3.5 的隐私断言明确豁免「卡片库 JSON」。
//
// 1.5 万条目暴力扫（XOR + popcount，<1ms/卡）不需要 ANN；64 位哈希拆高低两个 32 位字进 Uint32Array。

import { CATALOG_PATHS } from "../catalog/paths.ts";
import {
  MDM_ART_ID_PATTERN,
  PHASH_ALGORITHM,
  REFERENCE_ARTWORK_CROPS,
  cropRgba,
  cropRgbaPixels,
  type CardKind,
} from "../image/artwork.ts";
import { isPhash, phash } from "../image/phash.ts";
import { cellQueryRect, type ZoneId } from "./layout.ts";

/** 汉明距离 ≤ 该值判为确定命中 */
export const CONFIRMED_DISTANCE_MAX = 10;
/** 确定线之上、汉明距离 ≤ 该值的进入候选档。
 * 2026-12-22 真样本宽网标定：同卡不同格的距离抖动可达 16（7 个未识别格全落在 14–16，
 * 其中就有别格已 ≤10 确认的同卡），原候选线 13 把它们全部推出点选档、只留手动搜索。
 * 放宽到 16 后真样本 75 格无一落入「只能搜索」；确认线 10 不动——噪声格球内最小距离 12
 * 依旧进不了自动确认，候选档本就要用户点选，多出的假候选只影响建议列表不影响正确性。 */
export const CANDIDATE_DISTANCE_MAX = 16;
/** 候选档最多带出的条数 */
export const CANDIDATE_LIMIT = 5;
/** 显著领先升级的距离上限：候选格第一名 ≤ 该值且领先第二名 ≥ CONFIRMED_MARGIN_MIN 位时直接确认。
 * 2026-12-24 镜碎(Royal Finish)标定：工艺纹理是低频眩光带 + 稀疏亮斑，pHash 中位数阈值对单调灰度
 * 重映射不变（钳制/中值滤波零改善），局部亮斑修补也只救 2 位——重度仿真距离 14，只能落候选档。
 * 网格扫描（176 卡 × 无覆盖/轻/中/重，704 行）：top1 ≤14 且 margin ≥3 升级 44 格全部正确、零误升级；
 * margin 2 会出现 11–29 次误升级（近似卡对打平），margin 5 只剩 5 格——领先 3 位是唯一零误工作点。 */
export const CONFIRMED_DISTANCE_SOFT_MAX = 14;
/** 显著领先升级对第二名的最小领先位数 */
export const CONFIRMED_MARGIN_MIN = 3;

export type MatchCandidate = {
  cardId: number;
  distance: number;
  /** 命中的变体卡图 id：数字 = YGOPRODeck image id（异画 / 出框），字符串 = MDM 补充异画图 id；主图条目为 null */
  artId: number | string | null;
};

export type MatchResult =
  | { tier: "confirmed"; cardId: number; distance: number; artId: number | string | null }
  | { tier: "candidates"; candidates: MatchCandidate[]; bestDistance: number }
  | { tier: "unrecognized"; bestDistance: number };

/** 展开后的索引：standard 段在前，灵摆段紧随其后，每条目两个 32 位字 */
export type MatchIndex = {
  entryCount: number;
  /** 卡号，按分区后的条目顺序 */
  ids: number[];
  /** 变体卡图 id（数字 = YGOPRODeck image id，字符串 = MDM 补充异画图 id），主图条目为 null；与 ids 平行 */
  arts: (number | string | null)[];
  words: Uint32Array;
  /** ids[0, standardEnd) 是标准卡条目，[standardEnd, entryCount) 是灵摆条目 */
  standardEnd: number;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function sameCrop(a: unknown, b: { left: number; top: number; right: number; bottom: number }): boolean {
  return isRecord(a) && a.left === b.left && a.top === b.top && a.right === b.right && a.bottom === b.bottom;
}

/** 16 位小写 hex → [低 32 位字, 高 32 位字] */
function wordsFromHex(hash: string): [number, number] {
  if (!isPhash(hash)) throw new Error(`查询哈希非法：${hash}`);
  return [Number.parseInt(hash.slice(8), 16) >>> 0, Number.parseInt(hash.slice(0, 8), 16) >>> 0];
}

/** 防御式解析 + 展开：算法与裁剪比例不符即拒收（比例一改，旧索引整批作废） */
export function compileIndex(value: unknown): MatchIndex {
  if (!isRecord(value)) throw new Error("phash 索引不是对象");
  if (value.algorithm !== PHASH_ALGORITHM) {
    throw new Error(`phash 索引 algorithm=${String(value.algorithm)} 与运行时 ${PHASH_ALGORITHM} 不符，索引需要重建`);
  }
  const crops = value.crops;
  if (
    !isRecord(crops) ||
    !sameCrop(crops.standard, REFERENCE_ARTWORK_CROPS.standard) ||
    !sameCrop(crops.pendulum, REFERENCE_ARTWORK_CROPS.pendulum)
  ) {
    throw new Error("phash 索引的裁剪比例与运行时 REFERENCE_ARTWORK_CROPS 不一致，索引需要重建");
  }
  const entries = value.entries;
  if (!Array.isArray(entries)) throw new Error("phash 索引缺少 entries 数组");
  if (entries.length === 0) throw new Error("phash 索引没有任何条目");
  const parsed: { id: number; art: number | string | null; kind: CardKind; hash: string }[] = [];
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i];
    if (!isRecord(entry)) throw new Error(`entries[${i}] 不是对象`);
    const { id, art, kind, hash } = entry;
    if (typeof id !== "number" || !Number.isInteger(id) || id < 0) {
      throw new Error(`entries[${i}] 的 id 非法：${String(id)}`);
    }
    let artId: number | string | null = null;
    if (art !== undefined) {
      // 数字 = YGOPRODeck image id（正整数）；字符串 = MDM 补充异画的 imgserv 图 id（URL 安全字符）
      if (typeof art === "number" && Number.isInteger(art) && art > 0) artId = art;
      else if (typeof art === "string" && MDM_ART_ID_PATTERN.test(art)) artId = art;
      else throw new Error(`entries[${i}] 的变体图 id 非法：${String(art)}`);
    }
    if (kind !== "standard" && kind !== "pendulum") {
      throw new Error(`entries[${i}] 的 kind 非法：${String(kind)}`);
    }
    if (typeof hash !== "string" || !isPhash(hash)) {
      throw new Error(`entries[${i}] 的 hash 不是 16 位十六进制：${String(hash)}`);
    }
    parsed.push({ id, art: artId, kind, hash });
  }
  const standard = parsed.filter((entry) => entry.kind === "standard");
  const pendulum = parsed.filter((entry) => entry.kind === "pendulum");
  const ordered = [...standard, ...pendulum];
  const words = new Uint32Array(ordered.length * 2);
  const ids: number[] = [];
  const arts: (number | string | null)[] = [];
  for (const [pos, entry] of ordered.entries()) {
    ids.push(entry.id);
    arts.push(entry.art);
    const [low, high] = wordsFromHex(entry.hash);
    words[pos * 2] = low;
    words[pos * 2 + 1] = high;
  }
  return { entryCount: ordered.length, ids, arts, words, standardEnd: standard.length };
}

function popcount(x: number): number {
  x = x - ((x >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  x = (x + (x >>> 4)) & 0x0f0f0f0f;
  return (x * 0x01010101) >>> 24;
}

type Scan = {
  bestDistance: number;
  bestPos: number;
  /** 距离 ≤ CANDIDATE_DISTANCE_MAX 的条目，按距离升序、同距离按条目顺序 */
  collected: { pos: number; distance: number }[];
};

function scan(index: MatchIndex, query: [number, number], start: number, end: number): Scan {
  const words = index.words;
  let bestDistance = Number.POSITIVE_INFINITY;
  let bestPos = -1;
  const collected: { pos: number; distance: number }[] = [];
  for (let pos = start; pos < end; pos += 1) {
    const offset = pos * 2;
    const distance = popcount(words[offset] ^ query[0]) + popcount(words[offset + 1] ^ query[1]);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestPos = pos;
    }
    if (distance <= CANDIDATE_DISTANCE_MAX) collected.push({ pos, distance });
  }
  collected.sort((a, b) => a.distance - b.distance || a.pos - b.pos);
  return { bestDistance, bestPos, collected };
}

function toResult(index: MatchIndex, scanResult: Scan): MatchResult {
  if (scanResult.bestPos >= 0 && scanResult.bestDistance <= CONFIRMED_DISTANCE_MAX) {
    return {
      tier: "confirmed",
      cardId: index.ids[scanResult.bestPos],
      artId: index.arts[scanResult.bestPos] ?? null,
      distance: scanResult.bestDistance,
    };
  }
  if (scanResult.collected.length > 0) {
    // 同一卡号的主图与变体可能同时落进候选带：每卡只留距离最小的一条（artId 随之），
    // 不然点选列表会出现两张同名片；collected 已按（距离, 条目序）升序，平局保留先出现的主图条目
    const bestByCard = new Map<number, { pos: number; distance: number }>();
    for (const candidate of scanResult.collected) {
      const cardId = index.ids[candidate.pos];
      const previous = bestByCard.get(cardId);
      if (previous === undefined || candidate.distance < previous.distance) bestByCard.set(cardId, candidate);
    }
    return {
      tier: "candidates",
      bestDistance: scanResult.bestDistance,
      candidates: [...bestByCard.values()]
        .sort((a, b) => a.distance - b.distance || a.pos - b.pos)
        .slice(0, CANDIDATE_LIMIT)
        .map((candidate) => ({
          cardId: index.ids[candidate.pos],
          artId: index.arts[candidate.pos] ?? null,
          distance: candidate.distance,
        })),
    };
  }
  return { tier: "unrecognized", bestDistance: scanResult.bestDistance };
}

/** 预算好的哈希直接查（分档边界测试与调试用）；不传 range 搜全库 */
export function matchHash(index: MatchIndex, queryHash: string, range?: { start: number; end: number }): MatchResult {
  const query = wordsFromHex(queryHash);
  return toResult(index, scan(index, query, range?.start ?? 0, range?.end ?? index.entryCount));
}

/**
 * 显著领先升级（纯函数）：候选格第一名距确认线只差一点且明显甩开第二名时，直接确认为第一名。
 * 服务对象是镜碎等卡面工艺卡面——工艺纹理把真身卡推到 11–14 的候选带，但真身几乎总是显著领先
 * （近似卡对在工艺噪声下只会打平，margin ≥3 的假 top1 在 704 行标定样本里一次都没出现）。
 * 只有一个候选（没有第二名可比）不升级；确认档与未识别不动。
 */
export function promoteClearWinner(result: MatchResult): MatchResult {
  if (result.tier !== "candidates") return result;
  const [top, second] = result.candidates;
  if (top === undefined || second === undefined) return result;
  if (top.distance > CONFIRMED_DISTANCE_SOFT_MAX) return result;
  if (second.distance - top.distance < CONFIRMED_MARGIN_MIN) return result;
  return { tier: "confirmed", cardId: top.cardId, distance: top.distance, artId: top.artId };
}

function cropAndHash(
  pixels: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  zone: ZoneId,
  kind: CardKind,
  shiftX: number,
  shiftY: number,
  step: number,
): string {
  if (kind === "pendulum") {
    // 灵摆卡暂无 MD 实拍样本，沿用旧比例窗：整像素平移换算成比例偏移，越界由 cropRgba 收敛钳制
    const base = REFERENCE_ARTWORK_CROPS.pendulum;
    const dx = (shiftX * step) / width;
    const dy = (shiftY * step) / height;
    const crop = cropRgba(pixels, width, height, {
      left: base.left + dx,
      top: base.top + dy,
      right: base.right + dx,
      bottom: base.bottom + dy,
    });
    return phash(crop.data, crop.width, crop.height);
  }
  // 标准卡：Q 查询窗（layout.ts cellQueryRect）+ 整像素平移（已乘步长），越界由 cropRgbaPixels 收敛钳制
  const win = cellQueryRect(zone, { x: 0, y: 0, width, height });
  const crop = cropRgbaPixels(pixels, width, height, {
    x: win.x + shiftX * step,
    y: win.y + shiftY * step,
    width: win.width,
    height: win.height,
  });
  return phash(crop.data, crop.width, crop.height);
}

/**
 * 平移容差的搜索顺序：检测格位对卡面常有 ±1–2px 的系统性偏差（网格列距取整逐格漂移），
 * 一档错位就能把汉明距离推高 4–10 位。2026-12-21 真样本标定（75 格全试 ±3² 位移）：
 * 曼哈顿球 r≤1 救回 26 格、r≤2 补到 35 格、r=3 零增益；新鲜噪声格球内最小距离 12，不破确认线 10。
 * 偏移按半径升序排列，命中确认档即早退，常规格只花首档成本。
 */
const SHIFT_OFFSETS: readonly (readonly [number, number])[] = [
  [0, 0],
  // r=1：直邻 + 对角
  [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1],
  // r=2：轴向收尾
  [2, 0], [-2, 0], [0, 2], [0, -2],
];

/** 一个格像素 → 匹配结果。平移容差 + 灵摆双裁剪：每个偏移两套裁剪各搜各的段，
 * 取全偏移的最小距离（平局取更靠前的偏移 / 标准），确认档一出现立即返回。
 * 平移步长随格宽缩放：整数格距的取整误差随列数累积，1×（格宽 50）步长 1 即旧行为，2× 步长 2。
 * altPixels 是同一格的备选像素变体（如遮蔽前的原始像素）：遮蔽块与参考图原画互为噪声，
 * 真样本 2×2 对照（2026-12-21）clean 路 41 / raw 路 49 / 并集 55 确认——两路都搜，取全局最小。 */
export function matchCell(
  index: MatchIndex,
  zone: ZoneId,
  pixels: Uint8ClampedArray | Uint8Array,
  width: number,
  height: number,
  altPixels?: Uint8ClampedArray | Uint8Array,
): MatchResult {
  const step = Math.max(1, Math.round(width / 50));
  const variants = altPixels ? [pixels, altPixels] : [pixels];
  let best: Scan | null = null;
  for (const [shiftX, shiftY] of SHIFT_OFFSETS) {
    for (const variant of variants) {
      const standardScan = scan(index, wordsFromHex(cropAndHash(variant, width, height, zone, "standard", shiftX, shiftY, step)), 0, index.standardEnd);
      const pendulumScan = scan(index, wordsFromHex(cropAndHash(variant, width, height, zone, "pendulum", shiftX, shiftY, step)), index.standardEnd, index.entryCount);
      const offsetBest = pendulumScan.bestDistance < standardScan.bestDistance ? pendulumScan : standardScan;
      if (best === null || offsetBest.bestDistance < best.bestDistance) best = offsetBest;
    }
    if (best !== null && best.bestDistance <= CONFIRMED_DISTANCE_MAX) break;
  }
  if (best === null) throw new Error("SHIFT_OFFSETS 恒非空，匹配循环至少执行一轮");
  return toResult(index, best);
}

let session: Promise<MatchIndex> | null = null;

export type LoadMatchIndexOptions = { fetch?: typeof fetch };

/** 懒加载 phash 索引（/data/phash-index.json 静态资源）；并发去重，失败不缓存可重试 */
export function loadMatchIndex(options: LoadMatchIndexOptions = {}): Promise<MatchIndex> {
  if (!session) {
    const doFetch = options.fetch ?? fetch;
    const promise = (async () => {
      const response = await doFetch(CATALOG_PATHS.phashIndex, { cache: "no-cache" });
      if (!response.ok) throw new Error(`phash 索引请求失败：HTTP ${response.status}`);
      const text = await response.text();
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch (cause) {
        throw new Error("phash 索引不是合法 JSON", { cause });
      }
      return compileIndex(parsed);
    })();
    session = promise;
    promise.catch(() => {
      if (session === promise) session = null;
    });
  }
  return session;
}

export function resetMatchIndexForTests(): void {
  session = null;
}
