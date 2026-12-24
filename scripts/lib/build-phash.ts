// pHash 参考索引的构建：读卡片库与两张变体表 → 逐张下载主图与变体参考小图（缓存、并发受限、失败重试）
// → 解码并裁出插图 → 计算 pHash → 自检 → 写出 public/data/phash-index.json。产物里没有时间戳，同样的输入得到逐字节相同的文件。
//
// 每张卡一条主图条目；两张变体表里的每张变体图额外加一条带 art 的条目：
//   art-variants.json     数字 image id（MD 异画 / 出框，YGOPRODeck 卡图，与 MDM konamiID 一致）
//   mdm-art-variants.json 字符串 _id（MDM 补充异画，imgserv 图源）
// 参考图 404 只写进报告、索引里跳过该条；网络错误、5xx、解码失败这类「下次再跑可能就好了」
// 的问题视为构建失败：不覆盖已有索引，重跑时已下载的图从缓存续上。
import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import sharp from "sharp";
import { CATALOG_PATHS } from "../../src/lib/catalog/paths.ts";
import { cardImageFallbackUrl, mdmArtHashUrl } from "../../src/lib/catalog/image-sources.ts";
import {
  MDM_ART_ID_PATTERN,
  PHASH_ALGORITHM,
  REFERENCE_ARTWORK_CROPS,
  REFERENCE_IMAGE,
  cardKindOfType,
  compareArtValues,
  cropRgba,
  type CardKind,
  type PhashIndex,
  type PhashIndexEntry,
} from "../../src/lib/image/artwork.ts";
import { isPhash, phash } from "../../src/lib/image/phash.ts";
import { DEFAULT_PUBLIC_DIR } from "./build-cards.ts";
import { DEFAULT_CACHE_DIR, cachedFetchBytes, dropCached, type FetchLike } from "./fetch-cache.ts";

/** 构建脚本只用到卡片库里的卡号与类型 */
export type CatalogCardRef = { id: number; type: string };

export type BuildPhashOptions = {
  /** 产物所在的 public 目录，默认工程的 public/ */
  publicDir?: string;
  /** 抓取缓存目录（参考图放在其下的 cards_small/），默认 scripts/.cache */
  cacheDir?: string;
  /** 同时在途的下载数，默认 8 */
  concurrency?: number;
  /** 为真时忽略缓存重新下载（下载失败仍回退到旧缓存） */
  refresh?: boolean;
  /** 每次重试前的等待毫秒数，默认 DOWNLOAD_RETRY_DELAY_MS；测试用 */
  retryDelayMs?: number;
  /** 注入的 fetch，测试用 */
  fetch?: FetchLike;
  /** 抓取告警出口（刷新失败、改用旧缓存时），默认 console.warn */
  onWarning?: (message: string) => void;
  /** 报告输出，一行一条，默认 console.log */
  log?: (line: string) => void;
};

export type SkippedCard = { id: number; /** 变体参考图的 id：数字 = YGOPRODeck image id，字符串 = MDM 图 id；主图条目没有此字段 */ art?: number | string; error: string };

export type BuildPhashStats = {
  total: number;
  hashed: number;
  fromCache: number;
  downloaded: number;
  standard: number;
  pendulum: number;
  /** 变体参考哈希条数（异画 / 出框），standard / pendulum 只数主图条目 */
  variants: number;
};

export type BuildPhashResult = {
  index: PhashIndex;
  /** 写出的文件 */
  file: string;
  /** 参考图不存在（404）跳过、没进索引的图（含变体），网络类失败走构建失败 */
  missing: SkippedCard[];
  stats: BuildPhashStats;
  elapsedMs: number;
};

/** 下载失败后的重试次数，以及每次重试前的等待（线性退避） */
export const DOWNLOAD_RETRIES = 3;
export const DOWNLOAD_RETRY_DELAY_MS = 500;
const DOWNLOAD_TIMEOUT_MS = 30_000;
const DEFAULT_CONCURRENCY = 8;
/** 每处理这么多张打一行进度 */
const PROGRESS_EVERY = 500;

/** 解码一张参考图，裁出插图区域并计算 pHash */
export async function hashCardImage(image: Uint8Array, kind: CardKind): Promise<string> {
  const { data, info } = await sharp(Buffer.from(image.buffer, image.byteOffset, image.byteLength))
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const rgba = new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength);
  const crop = cropRgba(rgba, info.width, info.height, REFERENCE_ARTWORK_CROPS[kind]);
  return phash(crop.data, crop.width, crop.height);
}

export async function buildPhashIndex(options: BuildPhashOptions = {}): Promise<BuildPhashResult> {
  const startedAt = Date.now();
  const publicDir = options.publicDir ?? DEFAULT_PUBLIC_DIR;
  const cacheDir = options.cacheDir ?? DEFAULT_CACHE_DIR;
  const cards = await readCatalogCards(join(publicDir, CATALOG_PATHS.cards));
  const variants = await readArtVariants(cacheDir, options.onWarning);
  const fetchOptions = {
    cacheDir: join(cacheDir, "cards_small"),
    retries: DOWNLOAD_RETRIES,
    retryDelayMs: options.retryDelayMs ?? DOWNLOAD_RETRY_DELAY_MS,
    timeoutMs: DOWNLOAD_TIMEOUT_MS,
    refresh: options.refresh,
    fetch: options.fetch,
    onWarning: options.onWarning,
  };
  // 任务 = 每张卡的主图 + 两张变体表里该卡的每张变体图；变体 404 只跳过该变体
  const tasks: HashTask[] = cards.flatMap((card) => [
    { card, art: null },
    ...(variants.numeric.get(card.id) ?? []).map((art) => ({ card, art })),
    ...(variants.mdm.get(card.id) ?? []).map((art) => ({ card, art })),
  ]);
  const concurrency = Math.max(1, Math.floor(options.concurrency ?? DEFAULT_CONCURRENCY));
  const log = options.log ?? ((line: string) => console.log(line));

  const entries: PhashIndexEntry[] = [];
  const missing: SkippedCard[] = [];
  const transient: SkippedCard[] = [];
  const stats: BuildPhashStats = {
    total: tasks.length,
    hashed: 0,
    fromCache: 0,
    downloaded: 0,
    standard: 0,
    pendulum: 0,
    variants: 0,
  };
  let cursor = 0;
  let processed = 0;

  const worker = async () => {
    while (cursor < tasks.length) {
      const task = tasks[cursor] as HashTask;
      cursor += 1;
      const outcome = await processImage(task, fetchOptions);
      if (outcome.ok) {
        if (outcome.fromCache) stats.fromCache += 1;
        else stats.downloaded += 1;
        entries.push(outcome.entry);
      } else {
        (outcome.missing ? missing : transient).push({ id: task.card.id, ...(task.art === null ? {} : { art: task.art }), error: outcome.error });
      }
      processed += 1;
      if (processed % PROGRESS_EVERY === 0 || processed === tasks.length) {
        log(`  已处理 ${formatCount(processed)} / ${formatCount(stats.total)}`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, tasks.length) }, worker));

  // 瞬时故障：不拿一份缺斤短两的索引覆盖旧的
  if (transient.length > 0) {
    throw new Error(
      `${transient.length} 张参考图取不到或解不开，本次不写索引（重跑会从缓存续上）：\n` +
        transient.slice(0, 20).map((card) => `  ${describeTask(card)}：${card.error}`).join("\n"),
    );
  }
  if (tasks.length > 0 && entries.length === 0) {
    throw new Error("一张参考图都没取到，本次不写索引");
  }

  // 确定性排序：卡号升序，同卡号主条目在最前、数字变体按 image id 升序、字符串变体按字典序在后
  entries.sort((a, b) => a.id - b.id || compareArtValues(a.art, b.art));
  stats.hashed = entries.length;
  const kinds = new Map(cards.map((card) => [card.id, cardKindOfType(card.type)] as const));
  for (const entry of entries) {
    if (entry.art === undefined) stats[entry.kind] += 1;
    else stats.variants += 1;
  }
  const index: PhashIndex = {
    algorithm: PHASH_ALGORITHM,
    reference: { ...REFERENCE_IMAGE },
    crops: structuredClone(REFERENCE_ARTWORK_CROPS),
    entries,
  };
  const problems = checkPhashIndex(index, { count: entries.length, kindOf: (id) => kinds.get(id) ?? "standard" });
  if (problems.length > 0) {
    throw new Error(`索引自检没通过：\n${problems.map((problem) => `  ${problem}`).join("\n")}`);
  }

  const file = join(publicDir, CATALOG_PATHS.phashIndex);
  const elapsedMs = Date.now() - startedAt;
  await writeAtomically(file, `${JSON.stringify(index)}\n`);
  log(
    `pHash 索引 ${index.algorithm}：${formatCount(stats.hashed)} / ${formatCount(stats.total)} 张图` +
      `（缓存 ${formatCount(stats.fromCache)}，新下载 ${formatCount(stats.downloaded)}），耗时 ${(elapsedMs / 1000).toFixed(1)} 秒`,
  );
  log(`  标准卡 ${formatCount(stats.standard)}，灵摆卡 ${formatCount(stats.pendulum)}，变体哈希 ${formatCount(stats.variants)} 条，写到 ${file}`);
  if (missing.length > 0) {
    log(`  没有参考图、已跳过的卡（${missing.length}）：${missing.map(describeTask).join(" ")}`);
  }
  return { index, file, missing, stats, elapsedMs };
}

type HashTask = { card: CatalogCardRef; art: number | string | null };

function describeTask(task: { id: number; art?: number | string }): string {
  return task.art === undefined ? String(task.id) : `${task.id}/${task.art}`;
}

/** 两张变体表：数字 image id（YGOPRODeck）与字符串 _id（MDM 补充异画） */
type ArtVariants = { numeric: Map<number, number[]>; mdm: Map<number, string[]> };

/** 读 build-cards 写进缓存目录的两张变体表（卡号 → 变体图 id）；单张表缺失时告警并按无该类变体继续 */
async function readArtVariants(cacheDir: string, onWarning?: (message: string) => void): Promise<ArtVariants> {
  return {
    numeric: await readNumericVariants(join(cacheDir, "art-variants.json"), onWarning),
    mdm: await readMdmVariants(join(cacheDir, "mdm-art-variants.json"), onWarning),
  };
}

async function readNumericVariants(path: string, onWarning?: (message: string) => void): Promise<Map<number, number[]>> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(path, "utf8"));
  } catch (cause) {
    onWarning?.(`变体表 ${path} 读不到（${describe(cause)}），本次只算主图哈希；先运行 pnpm data:build 生成变体表`);
    return new Map();
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`变体表 ${path} 不是对象；先运行 pnpm data:build 重新生成`);
  }
  const variants = new Map<number, number[]>();
  for (const [key, value] of Object.entries(parsed)) {
    const id = Number(key);
    if (!Number.isInteger(id) || id <= 0 || !Array.isArray(value)) {
      throw new Error(`变体表 ${path} 的 ${JSON.stringify(key)} 条目不合法；先运行 pnpm data:build 重新生成`);
    }
    const arts = value.filter((art): art is number => Number.isInteger(art) && art > 0);
    if (arts.length > 0) variants.set(id, arts);
  }
  return variants;
}

async function readMdmVariants(path: string, onWarning?: (message: string) => void): Promise<Map<number, string[]>> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(path, "utf8"));
  } catch (cause) {
    onWarning?.(
      `MDM 补充异画表 ${path} 读不到（${describe(cause)}），本次不算补充异画哈希；先运行 pnpm data:build 生成`,
    );
    return new Map();
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`MDM 补充异画表 ${path} 不是对象；先运行 pnpm data:build 重新生成`);
  }
  const variants = new Map<number, string[]>();
  for (const [key, value] of Object.entries(parsed)) {
    const id = Number(key);
    if (!Number.isInteger(id) || id <= 0 || !Array.isArray(value)) {
      throw new Error(`MDM 补充异画表 ${path} 的 ${JSON.stringify(key)} 条目不合法；先运行 pnpm data:build 重新生成`);
    }
    const arts = value.filter((art): art is string => typeof art === "string" && MDM_ART_ID_PATTERN.test(art));
    if (arts.length > 0) variants.set(id, arts);
  }
  return variants;
}

type CardOutcome =
  | { ok: true; entry: PhashIndexEntry; fromCache: boolean }
  | { ok: false; error: string; /** 参考图确实不存在（404）而不是网络问题 */
    missing: boolean };

async function processImage(
  task: HashTask,
  fetchOptions: Parameters<typeof cachedFetchBytes>[1] & { cacheDir: string },
): Promise<CardOutcome> {
  const { card, art } = task;
  const kind = cardKindOfType(card.type);
  // MDM 补充异画走 imgserv（源图 webp），数字变体与主图走 YGOPRODeck 小图（jpg）——缓存后缀跟着图源走
  const url = typeof art === "string" ? mdmArtHashUrl(art) : cardImageFallbackUrl(art ?? card.id);
  const location = {
    cacheDir: fetchOptions.cacheDir,
    cacheKey: typeof art === "string" ? `${art}.webp` : `${art ?? card.id}.jpg`,
  };
  try {
    const fetched = await cachedFetchBytes(url, { ...fetchOptions, cacheKey: location.cacheKey });
    if (!fetched.ok) return { ok: false, error: fetched.error, missing: fetched.status === 404 };
    const entry: PhashIndexEntry = { id: card.id, kind, hash: await hashCardImage(fetched.body, kind) };
    if (art !== null) entry.art = art;
    return { ok: true, fromCache: fetched.fromCache, entry };
  } catch (cause) {
    // 图源用 200 回了一张解不开的东西（比如错误页）：不留缓存，否则重跑还是从缓存里读到坏文件
    await dropCached(url, location);
    return { ok: false, error: `解码或计算失败：${describe(cause)}`, missing: false };
  }
}

/** 自检：条目数、哈希格式、类别、（卡号, 变体）非降序——同卡号主条目在最前、变体按 compareArtValues 严格升序。
 *  返回发现的问题，空数组表示通过 */
export function checkPhashIndex(
  index: PhashIndex,
  expected: { count: number; kindOf: (id: number) => CardKind },
): string[] {
  const problems: string[] = [];
  if (index.entries.length !== expected.count) {
    problems.push(`条目数 ${index.entries.length} 不等于取得参考图的卡片数 ${expected.count}`);
  }
  let previousId = Number.NEGATIVE_INFINITY;
  let previousArt: number | string | undefined;
  let hasPrevious = false;
  for (const entry of index.entries) {
    if (!isPhash(entry.hash)) problems.push(`${entry.id} 的哈希 ${JSON.stringify(entry.hash)} 不是 16 位十六进制`);
    if (typeof entry.art === "number" && (!Number.isInteger(entry.art) || entry.art <= 0)) {
      problems.push(`${entry.id} 的变体 image id ${JSON.stringify(entry.art)} 不是正整数`);
    }
    if (typeof entry.art === "string" && !MDM_ART_ID_PATTERN.test(entry.art)) {
      problems.push(`${entry.id} 的 MDM 变体图 id ${JSON.stringify(entry.art)} 不是 URL 安全的 id`);
    }
    const expectedKind = expected.kindOf(entry.id);
    if (entry.kind !== expectedKind) problems.push(`${entry.id} 的类别是 ${entry.kind}，应为 ${expectedKind}`);
    if (hasPrevious && (entry.id < previousId || (entry.id === previousId && compareArtValues(entry.art, previousArt) <= 0))) {
      problems.push(`条目没有按（卡号, 变体）升序：${describeTask({ id: previousId, art: previousArt })} 之后出现 ${describeTask(entry)}`);
    }
    previousId = entry.id;
    previousArt = entry.art;
    hasPrevious = true;
  }
  return problems;
}

async function readCatalogCards(path: string): Promise<CatalogCardRef[]> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(path, "utf8"));
  } catch (cause) {
    throw new Error(`读不到卡片库 ${path}（${describe(cause)}）；先运行 pnpm data:build`);
  }
  if (!Array.isArray(parsed)) throw new Error(`卡片库 ${path} 的内容不是数组；先运行 pnpm data:build`);
  return parsed.map((card, position) => {
    const { id, type } = (card ?? {}) as Partial<CatalogCardRef>;
    if (typeof id !== "number" || typeof type !== "string") {
      throw new Error(`卡片库 ${path} 第 ${position + 1} 条缺卡号或类型`);
    }
    return { id, type };
  });
}

async function writeAtomically(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    await writeFile(temporary, content);
    await rename(temporary, path);
  } catch (cause) {
    await rm(temporary, { force: true });
    throw cause;
  }
}

/** 千分位写法固定用 en-US，不随运行环境变 */
const formatCount = (count: number): string => count.toLocaleString("en-US");

function describe(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const nested = "cause" in error && error.cause instanceof Error ? `：${describe(error.cause)}` : "";
  return `${error.message}${nested}`;
}
