// 卡组内同卡投票（纯逻辑）：逐格 pHash 匹配的候选带里，一部分格的真身就是
// 本卡组其他格已确认的卡——同一副卡组极少同时放两张画面近似到互入候选带的卡，
// 据此把候选格直接确认给已确认卡，减少用户手选。
// 确认档与未识别格不动；一格的候选列表若含多张已确认卡（罕见），取汉明距离最小的一张；
// 距离沿用该候选的原始距离（落在候选带），不虚报为确认档阈值内的值。

import type { MatchCandidate } from "./match.ts";
import type { RecognizedCell } from "./pipeline.ts";

/**
 * 原地改写命中投票的格，返回投票确认的格数。
 * 在逐格匹配全部完成后调用（pipeline 里两个引擎共用此入口）。
 */
export function applySameCardVote(cells: RecognizedCell[]): number {
  const confirmedDistances = new Map<number, number>();
  for (const cell of cells) {
    if (cell.result.tier !== "confirmed") continue;
    const prev = confirmedDistances.get(cell.result.cardId);
    if (prev === undefined || cell.result.distance < prev) {
      confirmedDistances.set(cell.result.cardId, cell.result.distance);
    }
  }
  let voted = 0;
  for (const cell of cells) {
    if (cell.result.tier !== "candidates") continue;
    let best: MatchCandidate | null = null;
    for (const candidate of cell.result.candidates) {
      const distance = confirmedDistances.get(candidate.cardId);
      if (distance === undefined) continue;
      if (best === null || candidate.distance < best.distance) best = candidate;
    }
    if (best === null) continue;
    cell.result = { tier: "confirmed", cardId: best.cardId, distance: best.distance, artId: best.artId };
    voted += 1;
  }
  return voted;
}
