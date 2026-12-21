// 卡组合法性校验：固定规则写死（主 40–45、额外 / 侧 ≤ 15、同名三区合计 ≤ 3），
// 会随官方调整的禁限表从卡片库读入（limit：0 禁用 / 1 限用 / 2 准限制）。
// 只输出结构化问题（类型、卡号、当前值、上限）；界面文案映射见 problem-text.ts，
// 禁限表的来源与生效日期随结果带出，由界面明确标注。
import type { Catalog } from "../catalog/load.ts";
import { cardDisplayName } from "../catalog/name.ts";
import type { BanlistLimit } from "../catalog/types.ts";
import type { Deck, DeckZone } from "./types.ts";

export const MAIN_MIN = 40;
export const MAIN_MAX = 45;
export const EXTRA_MAX = 15;
export const SIDE_MAX = 15;
export const COPIES_LIMIT = 3;

export type DeckProblem =
  | { type: "main-count"; count: number }
  | { type: "zone-over-limit"; zone: DeckZone; count: number; limit: number }
  | { type: "same-card-over-limit"; id: number; name: string; count: number; limit: number }
  | { type: "banned"; id: number; name: string }
  | { type: "limited-over"; id: number; name: string; count: number; limit: number }
  | { type: "not-in-md"; id: number; name: string | null };

export type ValidationResult = {
  problems: readonly DeckProblem[];
  /** 禁限表来源与生效日期，界面据此标注（如「Master Duel 禁限表 · 2026-01-01」） */
  banlist: { source: string; date: string };
};

/** 校验一副卡组。问题按确定性顺序排列：区域张数在前，逐卡问题按首次出现顺序（主 → 额外 → 侧） */
export function validateDeck(deck: Deck, catalog: Catalog): ValidationResult {
  const problems: DeckProblem[] = [];
  if (deck.main.length < MAIN_MIN || deck.main.length > MAIN_MAX) {
    problems.push({ type: "main-count", count: deck.main.length });
  }
  if (deck.extra.length > EXTRA_MAX) {
    problems.push({ type: "zone-over-limit", zone: "extra", count: deck.extra.length, limit: EXTRA_MAX });
  }
  if (deck.side.length > SIDE_MAX) {
    problems.push({ type: "zone-over-limit", zone: "side", count: deck.side.length, limit: SIDE_MAX });
  }

  // 同名卡按三个区域合计统计（spec：同名卡合计不超过 3 张）
  const totals = new Map<number, number>();
  for (const id of [...deck.main, ...deck.extra, ...deck.side]) {
    totals.set(id, (totals.get(id) ?? 0) + 1);
  }

  for (const [id, count] of totals) {
    const card = catalog.cardsById.get(id);
    if (!card || card.md === null) {
      // 卡号不在卡片库里（未知卡号）或在库里但不在 MD 卡池：名字可能拿不到（name 为 null）
      problems.push({ type: "not-in-md", id, name: card ? cardDisplayName(card) : null });
      continue;
    }
    const name = cardDisplayName(card);
    // Record<string, BanlistLimit> 索引在运行时可能落空，显式标注成可缺失再判断
    const limit: BanlistLimit | undefined = catalog.banlist.limits[String(id)];
    if (limit === 0) {
      problems.push({ type: "banned", id, name });
      continue;
    }
    if (limit !== undefined) {
      if (count > limit) problems.push({ type: "limited-over", id, name, count, limit });
      continue;
    }
    if (count > COPIES_LIMIT) {
      problems.push({ type: "same-card-over-limit", id, name, count, limit: COPIES_LIMIT });
    }
  }

  return { problems, banlist: { source: catalog.banlist.source, date: catalog.banlist.date } };
}
