// 服务端两跳查询链：deck_search.action（按卡组码检索）→ member_deck.action（卡组详情）。
// 链路与锚点依据 2026-12-22 实机验证（无需 Konami 登录态，全程不携带任何用户凭据）；
// fetch 由外部注入以便 node --test 用 stub 覆盖各分支。
// 错误分类：invalid（码不合法，正常不会走到这里，Route Handler 前置校验）/ not-found / upstream。

import { officialDeckSearchUrl } from "./links.ts";
import { parseDetailPage, parseSearchPage } from "./parse.ts";

const OFFICIAL_DB_ORIGIN = "https://www.db.yugioh-card.com";
// Konami 侧 WAF 对无 UA 的请求不友好，带常规浏览器 UA（实机抓样所用）
const REQUEST_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

export type DeckCodeLookupError = {
  reason: "invalid" | "not-found" | "upstream";
};

export type DeckCodeLookupSuccess = {
  code: string;
  name: string | null;
  main: number[];
  extra: number[];
  side: number[];
};

export type DeckCodeLookupResult =
  | { ok: true; deck: DeckCodeLookupSuccess }
  | { ok: false; error: DeckCodeLookupError };

/**
 * 按官方卡组码查询卡组。注入 fetchImpl 供测试；code 须已经过归一化校验。
 */
export async function lookupDeckByCode(
  code: string,
  fetchImpl: typeof fetch = fetch,
): Promise<DeckCodeLookupResult> {
  const headers = { "User-Agent": REQUEST_USER_AGENT };
  let hit: ReturnType<typeof parseSearchPage>;
  try {
    const searchRes = await fetchImpl(officialDeckSearchUrl(code), { headers });
    if (!searchRes.ok) return upstream();
    hit = parseSearchPage(await searchRes.text());
  } catch {
    return upstream();
  }
  if (hit.kind === "not-found") return { ok: false, error: { reason: "not-found" } };
  if (hit.kind === "unparsable") return upstream();

  let detail: ReturnType<typeof parseDetailPage>;
  try {
    const detailUrl =
      `${OFFICIAL_DB_ORIGIN}/yugiohdb/member_deck.action?ope=1&wname=MemberDeck` +
      `&cgid=${encodeURIComponent(hit.cgid)}&dno=${encodeURIComponent(hit.dno)}&request_locale=ja`;
    const detailRes = await fetchImpl(detailUrl, { headers });
    if (!detailRes.ok) return upstream();
    detail = parseDetailPage(await detailRes.text());
  } catch {
    return upstream();
  }
  if (detail.kind !== "ok") return upstream();

  return {
    ok: true,
    deck: {
      code,
      name: hit.name,
      main: detail.main,
      extra: detail.extra,
      side: detail.side,
    },
  };
}

function upstream(): DeckCodeLookupResult {
  return { ok: false, error: { reason: "upstream" } };
}
