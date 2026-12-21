// 构建脚本共用的抓取工具：带磁盘缓存的 fetch，请求失败时回退到旧缓存。只在 Node 里运行，不进前端 bundle。
//
// 缓存文件就是响应正文的原始字节（不包 JSON 外壳），所以数据源太大抓不动时，可以手动下载后直接放进缓存目录。
// 只有 2xx 响应才会写入缓存；每个缓存文件旁边有一个 .meta.json 记录来源地址与抓取时间。
// 文本接口 cachedFetch 建在字节接口 cachedFetchBytes 之上，两者共用同一份缓存；图片这类二进制内容用后者。
import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export type FetchLike = typeof fetch;

export type CachedFetchOptions = {
  /** 缓存目录，默认 scripts/.cache */
  cacheDir?: string;
  /** 缓存文件名；不给时用 URL 的哈希。只允许字母、数字、点、横线、下划线 */
  cacheKey?: string;
  /** 为真时忽略缓存重新请求（请求失败仍会回退到旧缓存） */
  refresh?: boolean;
  headers?: Record<string, string>;
  /** 单次请求（含读取正文）的超时毫秒数，默认 120 秒 */
  timeoutMs?: number;
  /** 网络错误、超时、408 / 429 / 5xx 时的额外重试次数，默认 0；其他 4xx 是明确答复，不重试 */
  retries?: number;
  /** 每次重试前等待的毫秒数（第 n 次重试等 n 倍），默认 0 */
  retryDelayMs?: number;
  /** 注入的 fetch，测试用 */
  fetch?: FetchLike;
  /** 告警出口，默认 console.warn */
  onWarning?: (message: string) => void;
};

export type CachedFetchSuccess = {
  ok: true;
  body: string;
  /** 正文来自缓存时恒为 200（缓存里只会有成功响应） */
  status: number;
  fromCache: boolean;
  /** 缓存文件的写入时间（ISO 8601）；本次刚抓取时为 null */
  cachedAt: string | null;
  /** 回退到旧缓存时说明原因，否则为 null */
  warning: string | null;
};

export type CachedFetchFailure = {
  ok: false;
  error: string;
  /** 最后一次失败响应的 HTTP 状态码；网络错误或超时时为 null */
  status: number | null;
};

export type CachedFetchResult = CachedFetchSuccess | CachedFetchFailure;

export type CachedFetchBytesResult =
  | Omit<CachedFetchSuccess, "body"> & { body: Uint8Array }
  | CachedFetchFailure;

type CacheMeta = { url: string; status: number; fetchedAt: string; contentType: string | null };

export const DEFAULT_CACHE_DIR = fileURLToPath(new URL("../.cache/", import.meta.url));

const DEFAULT_TIMEOUT_MS = 120_000;
const SAFE_KEY = /^[A-Za-z0-9._-]+$/;
const decoder = new TextDecoder();

/** 由 URL 推出稳定的缓存文件名：哈希前 24 位 + 路径里的扩展名 */
export function defaultCacheKey(url: string): string {
  const { pathname } = new URL(url);
  const extension = /\.[A-Za-z0-9]{1,8}$/.exec(pathname)?.[0] ?? "";
  return `${createHash("sha256").update(url).digest("hex").slice(0, 24)}${extension}`;
}

/** 文本正文；编码固定按 UTF-8 解 */
export async function cachedFetch(url: string, options: CachedFetchOptions = {}): Promise<CachedFetchResult> {
  const result = await cachedFetchBytes(url, options);
  return result.ok ? { ...result, body: decoder.decode(result.body) } : result;
}

/** 二进制正文（图片等） */
export async function cachedFetchBytes(url: string, options: CachedFetchOptions = {}): Promise<CachedFetchBytesResult> {
  const cacheDir = options.cacheDir ?? DEFAULT_CACHE_DIR;
  const key = options.cacheKey ?? defaultCacheKey(url);
  if (!SAFE_KEY.test(key)) {
    return { ok: false, error: `非法的缓存文件名：${key}`, status: null };
  }
  const filePath = join(cacheDir, key);
  const warn = options.onWarning ?? ((message: string) => console.warn(message));

  if (!options.refresh) {
    const cached = await readCache(filePath);
    if (cached) return fromCache(cached, null);
  }

  const fetched = await request(url, options);
  if (fetched.ok) {
    await writeAtomically(filePath, fetched.body);
    const meta: CacheMeta = {
      url,
      status: fetched.status,
      fetchedAt: new Date().toISOString(),
      contentType: fetched.contentType,
    };
    await writeAtomically(`${filePath}.meta.json`, JSON.stringify(meta, null, 2) + "\n");
    return { ok: true, body: fetched.body, status: fetched.status, fromCache: false, cachedAt: null, warning: null };
  }

  const cached = await readCache(filePath);
  if (cached) {
    const warning = `抓取 ${url} 失败（${fetched.error}），改用 ${cached.cachedAt} 的旧缓存 ${filePath}`;
    warn(warning);
    return fromCache(cached, warning);
  }
  return { ok: false, error: `抓取 ${url} 失败（${fetched.error}），且没有可用的缓存`, status: fetched.status };
}

/** 只走网络的文本请求，不读写缓存；备用地址链的中间步骤用它 */
export async function fetchText(url: string, options: RequestOptions = {}): Promise<RequestOutcome> {
  const outcome = await request(url, options);
  return outcome.ok ? { ...outcome, body: decoder.decode(outcome.body) } : outcome;
}

/** 读缓存里的文本；没有缓存时返回 null */
export async function readCached(url: string, options: CacheLocation = {}): Promise<CachedEntry | null> {
  const filePath = cacheFilePath(url, options);
  const cached = await readCache(filePath);
  return cached ? { body: decoder.decode(cached.body), cachedAt: cached.cachedAt, filePath } : null;
}

/** 把现成的内容写进缓存（手动下载的本地副本、备用地址取到的结果），之后读缓存直接命中 */
export async function seedCache(
  url: string,
  body: string | Uint8Array,
  options: CacheLocation & {
    /** 写进 .meta.json 的来源地址；默认与 url 相同 */
    fetchedFrom?: string;
  } = {},
): Promise<string> {
  const filePath = cacheFilePath(url, options);
  const meta: CacheMeta = { url: options.fetchedFrom ?? url, status: 200, fetchedAt: new Date().toISOString(), contentType: null };
  await writeAtomically(filePath, body);
  await writeAtomically(`${filePath}.meta.json`, JSON.stringify(meta, null, 2) + "\n");
  return filePath;
}

/** 删掉某个地址的缓存（比如取到的正文解不开时），连同 .meta.json；没有缓存时什么都不做 */
export async function dropCached(url: string, options: CacheLocation = {}): Promise<void> {
  const filePath = cacheFilePath(url, options);
  await Promise.all([rm(filePath, { force: true }), rm(`${filePath}.meta.json`, { force: true })]);
}

function fromCache(cached: { body: Uint8Array; cachedAt: string }, warning: string | null): CachedFetchBytesResult {
  return { ok: true, body: cached.body, status: 200, fromCache: true, cachedAt: cached.cachedAt, warning };
}

function cacheFilePath(url: string, options: CacheLocation): string {
  const key = options.cacheKey ?? defaultCacheKey(url);
  if (!SAFE_KEY.test(key)) throw new Error(`非法的缓存文件名：${key}`);
  return join(options.cacheDir ?? DEFAULT_CACHE_DIR, key);
}

export type CacheLocation = { cacheDir?: string; cacheKey?: string };
export type RequestOptions = Pick<CachedFetchOptions, "headers" | "timeoutMs" | "retries" | "retryDelayMs" | "fetch">;
export type CachedEntry = { body: string; cachedAt: string; filePath: string };

export type RequestOutcome =
  | { ok: true; status: number; body: string; contentType: string | null }
  | { ok: false; error: string; status: number | null };

type RequestBytesOutcome =
  | { ok: true; status: number; body: Uint8Array; contentType: string | null }
  | { ok: false; error: string; status: number | null };

async function request(url: string, options: CachedFetchOptions): Promise<RequestBytesOutcome> {
  const fetchImpl = options.fetch ?? fetch;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const attempts = (options.retries ?? 0) + 1;
  let failure: RequestBytesOutcome = { ok: false, error: "", status: null };

  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    if (attempt > 1 && options.retryDelayMs) await delay(options.retryDelayMs * (attempt - 1));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url, { headers: options.headers, signal: controller.signal });
      if (!response.ok) {
        failure = { ok: false, error: `HTTP ${response.status}`, status: response.status };
        // 408、429 与 5xx 可能过一会儿就好了；其余 4xx 是明确答复，重试没有意义
        if (!isTransientStatus(response.status)) break;
        continue;
      }
      const body = new Uint8Array(await response.arrayBuffer());
      return {
        ok: true,
        status: response.status,
        body,
        contentType: response.headers.get("content-type"),
      };
    } catch (cause) {
      const error =
        cause instanceof Error && cause.name === "AbortError" ? `超过 ${timeoutMs} 毫秒未响应` : describe(cause);
      failure = { ok: false, error, status: null };
    } finally {
      clearTimeout(timer);
    }
  }
  return failure;
}

async function readCache(filePath: string): Promise<{ body: Uint8Array; cachedAt: string } | null> {
  let body: Uint8Array;
  try {
    body = await readFile(filePath);
  } catch (cause) {
    if (isMissingFile(cause)) return null;
    throw cause;
  }
  let cachedAt: string;
  try {
    const meta = JSON.parse(await readFile(`${filePath}.meta.json`, "utf8")) as Partial<CacheMeta>;
    cachedAt = typeof meta.fetchedAt === "string" ? meta.fetchedAt : (await stat(filePath)).mtime.toISOString();
  } catch (cause) {
    if (!isMissingFile(cause) && !(cause instanceof SyntaxError)) throw cause;
    // 手动放进来的文件没有 .meta.json，退回用文件修改时间
    cachedAt = (await stat(filePath)).mtime.toISOString();
  }
  return { body, cachedAt };
}

async function writeAtomically(filePath: string, content: string | Uint8Array): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true });
  const temporary = `${filePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    await writeFile(temporary, content);
    await rename(temporary, filePath);
  } catch (cause) {
    await rm(temporary, { force: true });
    throw cause;
  }
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** 错误的说明；Node 的 fetch 失败时只说 "fetch failed"，真正原因在 cause 里，一并带上 */
function describe(cause: unknown): string {
  if (!(cause instanceof Error)) return String(cause);
  const nested = "cause" in cause && cause.cause instanceof Error ? `：${describe(cause.cause)}` : "";
  return `${cause.message}${nested}`;
}

function isMissingFile(cause: unknown): boolean {
  return typeof cause === "object" && cause !== null && "code" in cause && cause.code === "ENOENT";
}

/** 值得重试的 HTTP 状态：请求超时、被限流、服务端错误 */
function isTransientStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}
