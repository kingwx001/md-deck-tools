// 卡组内同卡投票（vote.ts）的单测：候选格命中本卡组已确认卡时直接确认，
// 多张已确认卡取距离最小者，无命中与互投不动，确认 / 未识别格原样。
import assert from "node:assert/strict";
import { it } from "node:test";
import type { PixelRect, ZoneId } from "./layout.ts";
import type { MatchResult } from "./match.ts";
import type { RecognizedCell } from "./pipeline.ts";
import { applySameCardVote } from "./vote.ts";

const RECT: PixelRect = { x: 0, y: 0, width: 50, height: 78 };

function cell(zone: ZoneId, result: MatchResult): RecognizedCell {
  return { zone, row: 0, column: 0, rect: RECT, badgeDetected: false, result };
}

function confirmed(id: number, distance = 4): MatchResult {
  return { tier: "confirmed", cardId: id, distance };
}

function candidates(ids: [number, number, number, number, number]): MatchResult {
  return {
    tier: "candidates",
    candidates: ids.map((cardId, i) => ({ cardId, distance: 11 + i })),
    bestDistance: 11,
  };
}

const UNRECOGNIZED: MatchResult = { tier: "unrecognized", bestDistance: 18 };

it("候选格命中本卡组已确认卡：改写为确认档（距离取候选距离）并计票", () => {
  const cells = [cell("main", confirmed(483)), cell("main", candidates([999, 483, 3, 4, 5]))];
  assert.equal(applySameCardVote(cells), 1);
  assert.deepEqual(cells[1].result, { tier: "confirmed", cardId: 483, distance: 12 });
});

it("候选列表含多张已确认卡：取汉明距离最小的一张", () => {
  const cells = [
    cell("main", confirmed(483, 10)),
    cell("main", confirmed(999, 5)),
    cell("main", { tier: "candidates", candidates: [{ cardId: 999, distance: 12 }, { cardId: 483, distance: 14 }], bestDistance: 12 }),
  ];
  assert.equal(applySameCardVote(cells), 1);
  assert.deepEqual(cells[2].result, { tier: "confirmed", cardId: 999, distance: 12 });
});

it("候选列表没有已确认卡：保持候选档；候选格互投不生效", () => {
  const cells = [
    cell("main", candidates([483, 2, 3, 4, 5])),
    cell("main", candidates([483, 2, 3, 4, 5])),
    cell("main", UNRECOGNIZED),
  ];
  assert.equal(applySameCardVote(cells), 0);
  assert.equal(cells[0].result.tier, "candidates");
  assert.equal(cells[1].result.tier, "candidates");
  assert.equal(cells[2].result.tier, "unrecognized");
});

it("已确认格与未识别格一律不动；返回票数为 0", () => {
  const cells = [cell("main", confirmed(483)), cell("extra", UNRECOGNIZED)];
  assert.equal(applySameCardVote(cells), 0);
  assert.deepEqual(cells[0].result, confirmed(483));
});
