// 官方卡组码输入归一化：把「直接粘贴的码 / 本站链接（?code=）/ 官方库链接（deck_code=）」
// 统一归一成一个可用于查询的码。规则见 design D7：
// trim → 小写 → 提取参数值（有则取，无则整串）→ 校验 6–12 位字母数字。
// 不做自由文本「猜码」——没有可靠边界，宁可不认。

export const DECK_CODE_PATTERN = /^[a-z0-9]{6,12}$/;

/**
 * 归一化卡组码输入。有效时返回归一后的码（小写字母数字），无效返回 null。
 */
export function normalizeDeckCodeInput(input: string): string | null {
  const trimmed = input.trim().toLowerCase();
  // 官方库搜索链接形如 deck_search.action?...&deck_code=7mk9ygn&request_locale=ja
  const deckCode = trimmed.match(/deck_code=([a-z0-9]+)/);
  if (deckCode) return finalize(deckCode[1]);
  // 本站链接形如 /deck?code=7mk9ygn；裸参数串 "code=..." 也接受
  const siteCode = trimmed.match(/(?:[?&]|^)code=([a-z0-9]+)/);
  if (siteCode) return finalize(siteCode[1]);
  return finalize(trimmed);
}

function finalize(candidate: string): string | null {
  return DECK_CODE_PATTERN.test(candidate) ? candidate : null;
}
