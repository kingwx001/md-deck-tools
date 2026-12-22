// 官方卡牌库同码搜索页 URL：查询代理第一跳与失败时的降级外链共用同一构造。
export function officialDeckSearchUrl(code: string): string {
  return (
    "https://www.db.yugioh-card.com/yugiohdb/deck_search.action" +
    `?ope=1&sess=1&wname=MemberDeck&deck_code=${encodeURIComponent(code)}&request_locale=ja`
  );
}
