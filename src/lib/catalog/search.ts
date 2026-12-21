// 卡片搜索：规范化（NFKC → 小写 → 去首尾空白）后按四级相关度排序——
// 卡号精确 > 名称完全 > 前缀 > 包含；同等相关度时 MD 卡池内的卡排前面（稳定排序保持卡号升序）。
// 纯函数，不依赖 DOM。规范化索引按 Catalog 对象缓存（WeakMap）：
// 加载器同一会话返回同一个 Catalog，多次输入不会重复规范化一万多张卡的名字。
import type { Catalog } from "./load.ts";
import type { CatalogCard } from "./types.ts";

/** 默认结果上限 */
export const SEARCH_LIMIT = 60;

export type SearchOptions = {
  /** 只返回 MD 卡池内的卡片，默认 true */
  onlyMd?: boolean;
  /** 返回条数上限，默认 SEARCH_LIMIT */
  limit?: number;
};

export type SearchResult = {
  /** 按相关度排序后的结果（不超过 limit） */
  items: readonly CatalogCard[];
  /** 全部匹配数（不受 limit 限制），界面用它判断是否提示「仅显示前 N 条」 */
  total: number;
  /** 匹配数超过返回条数 */
  truncated: boolean;
};

type IndexEntry = { card: CatalogCard; idText: string; names: readonly string[]; inMd: boolean };
type SearchIndex = readonly IndexEntry[];

const indexes = new WeakMap<Catalog, SearchIndex>();

/** 查询与卡名共用的规范化：全半角差异由 NFKC 抹平，大小写不敏感，首尾空白忽略 */
function normalize(text: string): string {
  return text.normalize("NFKC").toLowerCase().trim();
}

function searchIndex(catalog: Catalog): SearchIndex {
  let index = indexes.get(catalog);
  if (!index) {
    index = catalog.cards.map((card) => ({
      card,
      idText: String(card.id),
      names: [card.md?.nameZh ?? "", card.md?.nameJa ?? "", card.name]
        .map(normalize)
        .filter((name) => name !== ""),
      inMd: card.md !== null,
    }));
    indexes.set(catalog, index);
  }
  return index;
}

/** 相关度等级：0 卡号精确，1 名称完全，2 前缀，3 包含；4 表示不匹配 */
function relevance(entry: IndexEntry, needle: string): number {
  if (entry.idText === needle) return 0;
  let best = 4;
  for (const name of entry.names) {
    if (name === needle) return 1;
    if (name.startsWith(needle)) best = Math.min(best, 2);
    else if (name.includes(needle)) best = Math.min(best, 3);
  }
  return best;
}

export function searchCards(catalog: Catalog, query: string, options: SearchOptions = {}): SearchResult {
  const onlyMd = options.onlyMd ?? true;
  const limit = options.limit ?? SEARCH_LIMIT;
  const needle = normalize(query);
  // 空查询：不给出任何结果（界面据此不显示结果列表）
  if (needle === "") return { items: [], total: 0, truncated: false };

  const index = searchIndex(catalog);
  const matches: Array<{ entry: IndexEntry; level: number }> = [];
  for (const entry of index) {
    if (onlyMd && !entry.inMd) continue;
    const level = relevance(entry, needle);
    if (level !== 4) matches.push({ entry, level });
  }
  // Array.sort 是稳定排序：等级与 MD 标记都相同时保持卡号升序
  matches.sort((a, b) => a.level - b.level || (a.entry.inMd === b.entry.inMd ? 0 : a.entry.inMd ? -1 : 1));

  const items = matches.slice(0, limit).map((match) => match.entry.card);
  return { items, total: matches.length, truncated: matches.length > items.length };
}
