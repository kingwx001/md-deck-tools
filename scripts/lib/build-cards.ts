// 卡片库构建：读取四个数据源 → 合并 → 写出 public/data/ 下的产物与缓存目录里的变体表，并输出构建报告。
// 产物先全部写成临时文件，再逐个改名；中途出错时原有产物保持原样。
import { randomBytes } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CATALOG_PATHS } from "../../src/lib/catalog/paths.ts";
import type { CatalogBanlist, CatalogCardStats, CatalogManifest } from "../../src/lib/catalog/types.ts";
import { DEFAULT_CACHE_DIR } from "./fetch-cache.ts";
import { computeCatalogVersion, MD_NAME_ALIASES, mergeCards, type MergeReport } from "./merge-cards.ts";
import { loadSource, SOURCES, type LoadSourceOptions, type LoadedSource } from "./sources.ts";

/** 站点的 public 目录；产物写到它下面的 data/（路径与运行时读取的一致，见 src/lib/catalog/paths.ts） */
export const DEFAULT_PUBLIC_DIR = fileURLToPath(new URL("../../public/", import.meta.url));

export type BuildCardsOptions = LoadSourceOptions & {
  /** 产物所在的 public 目录，默认工程的 public/ */
  publicDir?: string;
  /** 生成时间的来源，默认当前时间 */
  now?: () => Date;
  /** 构建报告的输出，一行一条，默认 console.log */
  log?: (line: string) => void;
};

export type BuildCardsResult = {
  manifest: CatalogManifest;
  /** 写出的文件 */
  files: string[];
  report: MergeReport;
};

export async function buildCards(options: BuildCardsOptions = {}): Promise<BuildCardsResult> {
  const [ygoprodeck, masterDuel, banlistSource, mdmMeta] = await loadAll(
    ["ygoprodeck", "masterDuel", "banlist", "mdmMeta"],
    options,
  );

  const { cards, banlist, texts, cardStats, artVariants, mdmArtVariants, report } = mergeCards({
    ygoprodeck: parseJson(ygoprodeck, SOURCES.ygoprodeck),
    masterDuelRaw: parseJson(masterDuel, SOURCES.masterDuel),
    banlist: parseJson(banlistSource, SOURCES.banlist),
    masterDuelMeta: parseJson(mdmMeta, SOURCES.mdmMeta),
  });
  const version = computeCatalogVersion(cards, banlist, cardStats);
  const generatedAt = (options.now ?? (() => new Date()))().toISOString();
  const manifest: CatalogManifest = {
    version,
    generatedAt,
    cardCount: report.stats.cardCount,
    mdCardCount: report.stats.mdCardCount,
    banlist: { source: banlist.source, date: banlist.date, entries: report.stats.banlistEntries },
  };

  const publicDir = options.publicDir ?? DEFAULT_PUBLIC_DIR;
  // 变体表是 build-phash 的中间输入（公共产物无需携带），写进抓取缓存目录
  const cacheDir = options.cacheDir ?? DEFAULT_CACHE_DIR;
  const files: ReadonlyArray<readonly [path: string, content: string]> = [
    [join(publicDir, CATALOG_PATHS.cards), `${JSON.stringify(cards)}\n`],
    [join(publicDir, CATALOG_PATHS.banlist), `${JSON.stringify(banlist)}\n`],
    [join(publicDir, CATALOG_PATHS.cardTexts), `${JSON.stringify(texts)}\n`],
    [join(publicDir, CATALOG_PATHS.cardStats), `${JSON.stringify(cardStats)}\n`],
    [join(publicDir, CATALOG_PATHS.manifest), `${JSON.stringify(manifest, null, 2)}\n`],
    [join(cacheDir, "art-variants.json"), `${JSON.stringify(artVariants)}\n`],
    [join(cacheDir, "mdm-art-variants.json"), `${JSON.stringify(mdmArtVariants)}\n`],
  ];
  await writeAllAtomically(files);

  const log = options.log ?? ((line: string) => console.log(line));
  for (const line of formatBuildReport({
    manifest,
    banlist,
    report,
    texts,
    cardStats,
    sources: [
      { label: SOURCES.ygoprodeck.label, count: report.sourceCounts.ygoprodeck, loaded: ygoprodeck },
      { label: SOURCES.masterDuel.label, count: report.sourceCounts.masterDuel, loaded: masterDuel },
      { label: SOURCES.banlist.label, count: report.sourceCounts.banlist, loaded: banlistSource },
      { label: SOURCES.mdmMeta.label, count: report.sourceCounts.masterDuelMeta, loaded: mdmMeta },
    ],
  })) {
    log(line);
  }
  return { manifest, files: files.map(([path]) => path), report };
}

/** 数据源并行读取；有失败的等到全部结束后把原因一起报出来 */
async function loadAll(sources: readonly (keyof typeof SOURCES)[], options: LoadSourceOptions): Promise<LoadedSource[]> {
  const settled = await Promise.allSettled(sources.map((key) => loadSource(SOURCES[key], options)));
  const loaded: LoadedSource[] = [];
  const failures: string[] = [];
  for (const result of settled) {
    if (result.status === "fulfilled") loaded.push(result.value);
    else failures.push(describe(result.reason));
  }
  if (failures.length > 0) throw new Error(failures.join("\n"));
  return loaded;
}

function parseJson(source: LoadedSource, definition: { label: string }): unknown {
  try {
    return JSON.parse(source.body);
  } catch {
    throw new Error(`${definition.label}：内容不是合法的 JSON（来自 ${source.url ?? "缓存"}）`);
  }
}

/** 先把全部内容写进临时文件，都成功后再逐个改名；任何一步出错都删掉临时文件，原有产物不动 */
async function writeAllAtomically(files: ReadonlyArray<readonly [path: string, content: string]>): Promise<void> {
  const temporary: string[] = [];
  try {
    for (const [path, content] of files) {
      await mkdir(dirname(path), { recursive: true });
      const temp = `${path}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
      await writeFile(temp, content);
      temporary.push(temp);
    }
    for (const [index, [path]] of files.entries()) await rename(temporary[index] ?? "", path);
  } catch (cause) {
    for (const temp of temporary) await rm(temp, { force: true });
    throw cause;
  }
}

type ReportContext = {
  manifest: CatalogManifest;
  banlist: CatalogBanlist;
  report: MergeReport;
  texts: Record<string, string>;
  cardStats: Record<string, CatalogCardStats>;
  sources: ReadonlyArray<{ label: string; count: number; loaded: LoadedSource }>;
};

export function formatBuildReport(context: ReportContext): string[] {
  const { manifest, banlist, report } = context;
  const levels = countBanlistLevels(banlist);
  const lines = [
    `卡片库 ${manifest.version}（生成于 ${manifest.generatedAt}）`,
    `  卡片 ${formatCount(manifest.cardCount)} 张：Master Duel 卡池 ${formatCount(manifest.mdCardCount)} 张，` +
      `额外卡组 ${formatCount(report.stats.extraCardCount)} 张`,
    `  禁限表 ${banlist.source} · ${banlist.date}：${formatCount(manifest.banlist.entries)} 条` +
      `（禁止 ${levels.banned}、限制 ${levels.limited}、准限制 ${levels.semiLimited}）`,
    `  卡牌文本 ${formatCount(Object.keys(context.texts).length)} 条：MD 卡池的简中效果文本`,
    `  卡面数值 ${formatCount(Object.keys(context.cardStats).length)} 条：种族 / 属性 / 等级 / 攻守 / 连接 / 刻度`,
    `  变体卡图 ${formatCount(report.stats.variantCardCount)} 张卡：MD 异画 / 出框参考图 id（build-phash 据此加算变体哈希）`,
    `  MDM 补充异画 ${formatCount(report.mdmArt.added)} 张图 / ${formatCount(report.mdmArt.cards)} 张卡：` +
      `与 YGOPRODeck 变体重叠 ${formatCount(report.mdmArt.duplicates)}、不在卡池 ${formatCount(report.mdmArt.unknownCards)}、` +
      `字段非法 ${formatCount(report.mdmArt.invalid)}`,
    "数据源",
    ...context.sources.map(
      ({ label, count, loaded }) => `  ${label}：${formatCount(count)} 条，${describeLoaded(loaded)}`,
    ),
  ];

  const issues: string[] = [];
  const section = (title: string, items: string[]) => {
    if (items.length > 0) issues.push(`${title}（${items.length}）`, ...items.map((item) => `  ${item}`));
  };
  section(
    "未匹配的 MD 条目",
    report.unmatchedMasterDuel.map((entry) => `${entry.title}：卡片库里没有叫 ${entry.name} 的卡`),
  );
  section(
    "同名导致歧义的 MD 条目",
    report.ambiguousMatches.map((entry) => `${entry.title}：${entry.candidates.join(" / ")}`),
  );
  section(
    "英文名相同的记录",
    report.duplicateNames.map((group) => `${group.name}：${group.cards.map((card) => `${card.name}（${card.id}）`).join(" / ")}`),
  );
  section(
    "连到同一张卡的多条 MD 条目",
    report.duplicateMasterDuelEntries.map((entry) => `${entry.cardId}：${entry.titles.join(" / ")}`),
  );
  section(
    "跳过的记录",
    report.skippedRecords.map((record) => `${record.source} 第 ${record.index + 1} 条：${record.reason}`),
  );
  section("重复的卡号（保留第一条）", report.duplicateCardIds.map(String));
  section(
    "禁限表里没有对应卡号的条目",
    report.unmappedBanlistEntries.map((entry) => `Konami ID ${entry.konamiId}（限 ${entry.limit}）`),
  );
  section(
    "禁限表里取值非法的条目",
    report.invalidBanlistEntries.map((entry) => `Konami ID ${entry.konamiId}：${String(entry.value)}`),
  );
  section(
    "已应用的人工别名",
    report.appliedAliases.map((alias) => `${alias} → ${MD_NAME_ALIASES[alias] ?? ""}`),
  );
  section("用不上的人工别名（可以从表里删掉）", report.staleAliases);
  const missing = Object.entries(report.missingOptionalFields);
  if (missing.length > 0) {
    issues.push(`可选字段缺失：${missing.map(([field, count]) => `${field} ${formatCount(count)}`).join("、")}`);
  }
  lines.push(
    ...(issues.length > 0 ? ["需要注意", ...issues.map((line) => `  ${line}`)] : ["没有需要处理的连接问题"]),
  );
  return lines;
}

function countBanlistLevels(banlist: CatalogBanlist): { banned: number; limited: number; semiLimited: number } {
  const levels = { banned: 0, limited: 0, semiLimited: 0 };
  for (const limit of Object.values(banlist.limits)) {
    if (limit === 0) levels.banned += 1;
    else if (limit === 1) levels.limited += 1;
    else levels.semiLimited += 1;
  }
  return levels;
}

function describeLoaded(loaded: LoadedSource): string {
  const origin = loaded.url === null ? `缓存（${loaded.cachedAt} 抓取）` : loaded.url;
  return loaded.warning === null ? origin : `${origin}；${loaded.warning}`;
}

/** 千分位写法固定用 en-US，不随运行环境变 */
const formatCount = (count: number): string => count.toLocaleString("en-US");

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
