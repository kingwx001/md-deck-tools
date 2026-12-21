// pHash 参考索引的构建：读卡片库 → 逐张下载参考小图（缓存、并发受限、失败重试）→ 解码并裁出插图 → 计算 pHash
// → 自检 → 写出 public/data/phash-index.json。产物里没有时间戳，同样的输入得到逐字节相同的文件。
//
// 参考图 404 的卡只写进报告、索引里跳过。网络错误、5xx、解码失败这类「下次再跑可能就好了」的问题视为构建失败：
// 不覆盖已有索引，重跑时已下载的图从缓存续上。
import { randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import sharp from "sharp";
import { CATALOG_PATHS } from "../../src/lib/catalog/paths.ts";
import { cardImageFallbackUrl } from "../../src/lib/catalog/image-sources.ts";
import {
  ARTWORK_CROPS,
  PHASH_ALGORITHM,
  REFERENCE_IMAGE,
  cardKindOfType,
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

export type SkippedCard = { id: number; error: string };

export type BuildPhashStats = {
  total: number;
  hashed: number;
  fromCache: number;
  downloaded: number;
  standard: number;
  pendulum: number;
};

export type BuildPhashResult = {
  index: PhashIndex;
  /** 写出的文件 */
  file: string;
  /** 参考图不存在（404）的卡，索引里没有它们 */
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
  const crop = cropRgba(rgba, info.width, info.height, ARTWORK_CROPS[kind]);
  return phash(crop.data, crop.width, crop.height);
}

export async function buildPhashIndex(options: BuildPhashOptions = {}): Promise<BuildPhashResult> {
  const startedAt = Date.now();
  const publicDir = options.publicDir ?? DEFAULT_PUBLIC_DIR;
  const cards = await readCatalogCards(join(publicDir, CATALOG_PATHS.cards));
  const fetchOptions = {
    cacheDir: join(options.cacheDir ?? DEFAULT_CACHE_DIR, "cards_small"),
    retries: DOWNLOAD_RETRIES,
    retryDelayMs: options.retryDelayMs ?? DOWNLOAD_RETRY_DELAY_MS,
    timeoutMs: DOWNLOAD_TIMEOUT_MS,
    refresh: options.refresh,
    fetch: options.fetch,
    onWarning: options.onWarning,
  };
  const concurrency = Math.max(1, Math.floor(options.concurrency ?? DEFAULT_CONCURRENCY));
  const log = options.log ?? ((line: string) => console.log(line));

  const entries: PhashIndexEntry[] = [];
  const missing: SkippedCard[] = [];
  const transient: SkippedCard[] = [];
  const stats: BuildPhashStats = { total: cards.length, hashed: 0, fromCache: 0, downloaded: 0, standard: 0, pendulum: 0 };
  let cursor = 0;
  let processed = 0;

  const worker = async () => {
    while (cursor < cards.length) {
      const card = cards[cursor] as CatalogCardRef;
      cursor += 1;
      const outcome = await processCard(card, fetchOptions);
      if (outcome.ok) {
        if (outcome.fromCache) stats.fromCache += 1;
        else stats.downloaded += 1;
        entries.push(outcome.entry);
      } else {
        (outcome.missing ? missing : transient).push({ id: card.id, error: outcome.error });
      }
      processed += 1;
      if (processed % PROGRESS_EVERY === 0 || processed === cards.length) {
        log(`  已处理 ${formatCount(processed)} / ${formatCount(stats.total)}`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, cards.length) }, worker));

  // 瞬时故障：不拿一份缺斤短两的索引覆盖旧的
  if (transient.length > 0) {
    throw new Error(
      `${transient.length} 张参考图取不到或解不开，本次不写索引（重跑会从缓存续上）：\n` +
        transient.slice(0, 20).map((card) => `  ${card.id}：${card.error}`).join("\n"),
    );
  }
  if (cards.length > 0 && entries.length === 0) {
    throw new Error("一张参考图都没取到，本次不写索引");
  }

  entries.sort((a, b) => a.id - b.id);
  stats.hashed = entries.length;
  const kinds = new Map(cards.map((card) => [card.id, cardKindOfType(card.type)] as const));
  for (const entry of entries) stats[entry.kind] += 1;
  const index: PhashIndex = {
    algorithm: PHASH_ALGORITHM,
    reference: { ...REFERENCE_IMAGE },
    crops: structuredClone(ARTWORK_CROPS),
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
    `pHash 索引 ${index.algorithm}：${formatCount(stats.hashed)} / ${formatCount(stats.total)} 张` +
      `（缓存 ${formatCount(stats.fromCache)}，新下载 ${formatCount(stats.downloaded)}），耗时 ${(elapsedMs / 1000).toFixed(1)} 秒`,
  );
  log(`  标准卡 ${formatCount(stats.standard)}，灵摆卡 ${formatCount(stats.pendulum)}，写到 ${file}`);
  if (missing.length > 0) {
    log(`  没有参考图、已跳过的卡（${missing.length}）：${missing.map((card) => card.id).join(" ")}`);
  }
  return { index, file, missing, stats, elapsedMs };
}

type CardOutcome =
  | { ok: true; entry: PhashIndexEntry; fromCache: boolean }
  | { ok: false; error: string; /** 参考图确实不存在（404）而不是网络问题 */
    missing: boolean };

async function processCard(
  card: CatalogCardRef,
  fetchOptions: Parameters<typeof cachedFetchBytes>[1] & { cacheDir: string },
): Promise<CardOutcome> {
  const kind = cardKindOfType(card.type);
  const url = cardImageFallbackUrl(card.id);
  const location = { cacheDir: fetchOptions.cacheDir, cacheKey: `${card.id}.jpg` };
  try {
    const fetched = await cachedFetchBytes(url, { ...fetchOptions, cacheKey: location.cacheKey });
    if (!fetched.ok) return { ok: false, error: fetched.error, missing: fetched.status === 404 };
    return { ok: true, fromCache: fetched.fromCache, entry: { id: card.id, kind, hash: await hashCardImage(fetched.body, kind) } };
  } catch (cause) {
    // 图源用 200 回了一张解不开的东西（比如错误页）：不留缓存，否则重跑还是从缓存里读到坏文件
    await dropCached(url, location);
    return { ok: false, error: `解码或计算失败：${describe(cause)}`, missing: false };
  }
}

/** 自检：条目数、哈希格式、灵摆卡的类别、卡号严格升序。返回发现的问题，空数组表示通过 */
export function checkPhashIndex(
  index: PhashIndex,
  expected: { count: number; kindOf: (id: number) => CardKind },
): string[] {
  const problems: string[] = [];
  if (index.entries.length !== expected.count) {
    problems.push(`条目数 ${index.entries.length} 不等于取得参考图的卡片数 ${expected.count}`);
  }
  let previousId = Number.NEGATIVE_INFINITY;
  for (const entry of index.entries) {
    if (!isPhash(entry.hash)) problems.push(`${entry.id} 的哈希 ${JSON.stringify(entry.hash)} 不是 16 位十六进制`);
    const expectedKind = expected.kindOf(entry.id);
    if (entry.kind !== expectedKind) problems.push(`${entry.id} 的类别是 ${entry.kind}，应为 ${expectedKind}`);
    if (entry.id <= previousId) problems.push(`卡号没有严格升序：${previousId} 之后出现 ${entry.id}`);
    previousId = entry.id;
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
