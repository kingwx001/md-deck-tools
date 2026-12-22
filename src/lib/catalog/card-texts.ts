// 运行时卡文加载器：从站内静态资源读 card-texts.json（卡号 → 简中卡文，MD 卡池的 sc_text）。
// 产物体积大（数 MB），不进首屏——只在识别页的卡详情面板首次打开时才请求。
// 懒加载单例 + 注入式 fetch，与 match.ts / load.ts 同一模式：并发去重、失败不缓存可重试。
import { CATALOG_PATHS } from "./paths.ts";

/** 卡号 → 简中卡文；没有 MD 条目或 sc_text 缺失的卡不出现 */
export type CardTexts = ReadonlyMap<number, string>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 防御式解析：键全为卡号、值为非空字符串，键或值的形状不对就整份拒收（产物由自家管线生成，形状变了就是 bug） */
export function compileCardTexts(value: unknown): CardTexts {
  if (!isRecord(value)) throw new Error("卡牌文本不是对象");
  const texts = new Map<number, string>();
  for (const [key, text] of Object.entries(value)) {
    if (!/^\d+$/.test(key)) throw new Error(`卡牌文本的键 ${JSON.stringify(key)} 不是卡号`);
    if (typeof text !== "string" || text === "") throw new Error(`卡牌文本 ${key} 的值不是非空字符串`);
    texts.set(Number(key), text);
  }
  if (texts.size === 0) throw new Error("卡牌文本没有任何条目");
  return texts;
}

let session: Promise<CardTexts> | null = null;

export type LoadCardTextsOptions = { fetch?: typeof fetch };

/** 懒加载卡文表（/data/card-texts.json 静态资源）；并发去重，失败不缓存可重试 */
export function loadCardTexts(options: LoadCardTextsOptions = {}): Promise<CardTexts> {
  if (!session) {
    const doFetch = options.fetch ?? fetch;
    const promise = (async () => {
      const response = await doFetch(CATALOG_PATHS.cardTexts, { cache: "no-cache" });
      if (!response.ok) throw new Error(`卡牌文本请求失败：HTTP ${response.status}`);
      const body = await response.text();
      let parsed: unknown;
      try {
        parsed = JSON.parse(body);
      } catch (cause) {
        throw new Error("卡牌文本不是合法 JSON", { cause });
      }
      return compileCardTexts(parsed);
    })();
    session = promise;
    promise.catch(() => {
      if (session === promise) session = null;
    });
  }
  return session;
}

export function resetCardTextsForTests(): void {
  session = null;
}
