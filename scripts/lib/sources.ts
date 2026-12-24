// 构建脚本的数据源：地址、缓存文件名、环境变量覆盖，以及「先看缓存、再抓取、失败回退旧缓存」的读取流程。
// 只在 Node 里运行，不进前端 bundle。
//
// 每个数据源都能用环境变量覆盖：给 http(s) 地址时改请求那个地址（总是真的去请求，不拿缓存顶替），
// 给本地文件路径时直接读文件并把内容写进缓存，之后不带环境变量也能构建。
// GitHub Pages 在部分网络下极慢或不可达，所以禁限表另有 GitHub API 的备用地址。
import { readFile } from "node:fs/promises";
import { DEFAULT_CACHE_DIR, fetchText, readCached, seedCache, type FetchLike } from "./fetch-cache.ts";

export type FetchedContent = { body: string; url: string };

type SourceContext = { url: string; fetch?: FetchLike; timeoutMs: number };

export type SourceDefinition = {
  /** 报告与报错里用的名字 */
  label: string;
  /** 覆盖地址或本地副本路径的环境变量 */
  env: string;
  /** 缓存文件名 */
  cacheKey: string;
  /** 默认地址 */
  url: string;
  /** 单次请求（含读取正文）的超时毫秒数 */
  timeoutMs: number;
  fetch: (context: SourceContext) => Promise<FetchedContent>;
};

const GITHUB_API_HEADERS = { Accept: "application/vnd.github.raw+json", "User-Agent": "md-deck-tools" };

const fetchDirect = (context: SourceContext): Promise<FetchedContent> => fetchOrThrow(context.url, context);

const BANLIST_REPO = "DawnbrandBots/yaml-yugi-limit-regulation";
/** GitHub Contents API 上禁限表所在目录；raw 媒体类型直接返回文件内容 */
export const BANLIST_API_DIR = `https://api.github.com/repos/${BANLIST_REPO}/contents/data/master-duel/`;
/** 仓库里的文件若只是指针，内容就是一个带日期的文件名 */
const BANLIST_POINTER = /^(\d{4}-\d{2}-\d{2}\.vector\.json)\s*$/;

/** 禁限表：默认地址失败时改走 GitHub API；拿到的若是指针，再顺着取带日期的文件。覆盖过地址时只请求覆盖的地址 */
async function fetchBanlist(context: SourceContext): Promise<FetchedContent> {
  if (context.url !== SOURCES.banlist.url) return fetchOrThrow(context.url, context);
  try {
    return await fetchOrThrow(context.url, context);
  } catch (primaryError) {
    try {
      const current = await fetchOrThrow(`${BANLIST_API_DIR}current.vector.json`, context, GITHUB_API_HEADERS);
      const pointer = BANLIST_POINTER.exec(current.body);
      return pointer === null
        ? current
        : fetchOrThrow(`${BANLIST_API_DIR}${pointer[1]}`, context, GITHUB_API_HEADERS);
    } catch (fallbackError) {
      throw new Error(
        `GitHub Pages 失败（${describe(primaryError)}），GitHub API 备用地址也失败（${describe(fallbackError)}）`,
      );
    }
  }
}

async function fetchOrThrow(
  url: string,
  context: SourceContext,
  headers?: Record<string, string>,
): Promise<FetchedContent> {
  const outcome = await fetchText(url, { fetch: context.fetch, timeoutMs: context.timeoutMs, headers });
  if (!outcome.ok) throw new Error(outcome.error);
  return { body: outcome.body, url };
}

/** MDM cards API 的单页上限（2026-12-24 实测再大被截断成 3000） */
const MDM_META_PAGE_LIMIT = 3000;

/** MasterDuelMeta cards：响应是纯数组（无包装），按 ?limit=3000&skip=N 翻页，返回不足一页即最后一页；
 *  全量约 1.5 万条、6 页。这里把各页拼回一个数组再交给缓存 */
async function fetchMdmMeta(context: SourceContext): Promise<FetchedContent> {
  const pages: unknown[][] = [];
  for (let skip = 0; ; skip += MDM_META_PAGE_LIMIT) {
    const separator = context.url.includes("?") ? "&" : "?";
    const page = await fetchOrThrow(`${context.url}${separator}limit=${MDM_META_PAGE_LIMIT}&skip=${skip}`, context);
    let parsed: unknown;
    try {
      parsed = JSON.parse(page.body);
    } catch (cause) {
      throw new Error(`MDM 第 ${pages.length + 1} 页不是合法 JSON（${describe(cause)}）`);
    }
    if (!Array.isArray(parsed)) throw new Error(`MDM 第 ${pages.length + 1} 页的响应不是数组`);
    pages.push(parsed);
    if (parsed.length < MDM_META_PAGE_LIMIT) break;
  }
  return { body: JSON.stringify(pages.flat()), url: context.url };
}

export const SOURCES = {
  ygoprodeck: {
    label: "YGOPRODeck cardinfo",
    env: "MDT_SOURCE_YGOPRODECK",
    cacheKey: "ygoprodeck-cardinfo-misc.json",
    url: "https://db.ygoprodeck.com/api/v7/cardinfo.php?misc=yes",
    timeoutMs: 300_000,
    fetch: fetchDirect,
  } satisfies SourceDefinition,
  masterDuel: {
    label: "yaml-yugi master-duel-raw",
    env: "MDT_SOURCE_MASTER_DUEL",
    cacheKey: "master-duel-raw.json",
    url: "https://dawnbrandbots.github.io/yaml-yugi/master-duel-raw.json",
    timeoutMs: 900_000,
    fetch: fetchDirect,
  } satisfies SourceDefinition,
  banlist: {
    label: "yaml-yugi-limit-regulation master-duel",
    env: "MDT_SOURCE_BANLIST",
    cacheKey: "master-duel-current.vector.json",
    url: "https://dawnbrandbots.github.io/yaml-yugi-limit-regulation/master-duel/current.vector.json",
    timeoutMs: 60_000,
    fetch: fetchBanlist,
  } satisfies SourceDefinition,
  mdmMeta: {
    label: "MasterDuelMeta cards",
    env: "MDT_SOURCE_MDM_META",
    cacheKey: "mdm-meta-cards.json",
    url: "https://masterduelmeta.com/api/v1/cards",
    timeoutMs: 120_000,
    fetch: fetchMdmMeta,
  } satisfies SourceDefinition,
};

export type LoadSourceOptions = {
  /** 缓存目录，默认 scripts/.cache */
  cacheDir?: string;
  /** 为真时忽略缓存重新抓取；抓取失败仍会回退到旧缓存 */
  refresh?: boolean;
  /** 环境变量，默认 process.env；测试用 */
  env?: Record<string, string | undefined>;
  /** 注入的 fetch，测试用 */
  fetch?: FetchLike;
  /** 告警出口，默认 console.warn */
  onWarning?: (message: string) => void;
};

export type LoadedSource = {
  /** 实际读取的地址或文件路径；正文来自缓存时为 null */
  url: string | null;
  body: string;
  /** 正文来自缓存（含刷新失败后的回退）时为缓存的抓取时间，否则为 null */
  cachedAt: string | null;
  /** 回退到旧缓存时说明原因，否则为 null */
  warning: string | null;
};

export async function loadSource(source: SourceDefinition, options: LoadSourceOptions = {}): Promise<LoadedSource> {
  const location = { cacheDir: options.cacheDir ?? DEFAULT_CACHE_DIR, cacheKey: source.cacheKey };
  const override = (options.env ?? process.env)[source.env]?.trim() || undefined;
  const context: SourceContext = { url: override ?? source.url, fetch: options.fetch, timeoutMs: source.timeoutMs };

  if (override !== undefined && !isHttpUrl(override)) {
    let body: string;
    try {
      body = await readFile(override, "utf8");
    } catch (cause) {
      throw new Error(`${source.label}：读取本地副本 ${override} 失败（${describe(cause)}）`);
    }
    await seedCache(source.url, body, { ...location, fetchedFrom: override });
    return { url: override, body, cachedAt: null, warning: null };
  }

  // 不刷新、也没有覆盖地址时直接用缓存；显式给出的地址总是真的去请求，缓存不抢在它前面
  if (override === undefined && !options.refresh) {
    const cached = await readCached(source.url, location);
    if (cached) return { url: null, body: cached.body, cachedAt: cached.cachedAt, warning: null };
  }

  try {
    const fetched = await source.fetch(context);
    await seedCache(source.url, fetched.body, { ...location, fetchedFrom: fetched.url });
    return { url: fetched.url, body: fetched.body, cachedAt: null, warning: null };
  } catch (cause) {
    // 只有主动刷新才回退：覆盖地址失败就应当报错，否则换数据源验证时会被缓存悄悄顶替
    const cached = override === undefined && options.refresh ? await readCached(source.url, location) : null;
    if (cached) {
      const warning = `${source.label}：重新抓取失败（${describe(cause)}），改用 ${cached.cachedAt} 的旧缓存`;
      (options.onWarning ?? console.warn)(warning);
      return { url: null, body: cached.body, cachedAt: cached.cachedAt, warning };
    }
    throw new Error(
      override === undefined
        ? `${source.label}：获取失败（${describe(cause)}），且没有可用的缓存`
        : `${source.label}：获取 ${override} 失败（${describe(cause)}）`,
    );
  }
}

function isHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
