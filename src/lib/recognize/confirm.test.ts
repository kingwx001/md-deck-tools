// 结果确认表聚合逻辑（confirm.ts）的单测：同卡聚合份数、档位分列、
// 用户覆盖（候选点选 / 搜索替换）并入与新增、picked 徽标语义、空区。
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildConfirmTable,
  highlightCellIndexes,
  zonesFromConfirmTable,
  type ConfirmOverrides,
} from "./confirm.ts";
import type { MatchResult } from "./match.ts";
import type { PixelRect, ZoneId } from "./layout.ts";
import type { RecognizedCell, RecognizedDeck } from "./pipeline.ts";

const RECT: PixelRect = { x: 0, y: 0, width: 50, height: 78 };

function cell(zone: ZoneId, result: MatchResult): RecognizedCell {
  return { zone, row: 0, column: 0, rect: RECT, badgeDetected: false, result };
}

function confirmed(id: number): MatchResult {
  return { tier: "confirmed", cardId: id, distance: 4, artId: null };
}

function candidates(ids: [number, number, number, number, number]): MatchResult {
  return {
    tier: "candidates",
    candidates: ids.map((cardId, i) => ({ cardId, distance: 11 + i, artId: null })),
    bestDistance: 11,
  };
}

const UNRECOGNIZED: MatchResult = { tier: "unrecognized", bestDistance: 18 };

/** cells 顺序即 deck.cells 顺序（主区在前、行优先）；counts/totals 是 pipeline 产物但确认表不读它们 */
function deckOf(cells: RecognizedCell[]): RecognizedDeck {
  return {
    layoutId: "deck-edit",
    width: 719,
    height: 802,
    cells,
    slots: cells.map((c) => ({ ...c, empty: false })),
    counts: { main: [], extra: [] },
    totals: { main: 0, extra: 0 },
  };
}

describe("buildConfirmTable", () => {
  it("同卡聚合成一行展示份数，候选 / 未识别每格单独一行等待处理", () => {
    const deck = deckOf([
      cell("main", confirmed(483)),
      cell("main", confirmed(483)),
      cell("main", confirmed(483)),
      cell("main", confirmed(41546)),
      cell("main", candidates([1, 2, 3, 4, 5])),
      cell("main", UNRECOGNIZED),
      cell("extra", confirmed(999)),
    ]);
    const table = buildConfirmTable(deck, new Map());

    const { rows, assigned, filled } = table.zones.main;
    assert.deepEqual(
      rows.map((row) => row.kind),
      ["card", "card", "candidates", "unrecognized"],
    );
    const [rowA, rowB, rowCand, rowUnrec] = rows;
    assert.deepEqual(rowA, { kind: "card", cardId: 483, artId: null, count: 3, picked: false });
    assert.deepEqual(rowB, { kind: "card", cardId: 41546, artId: null, count: 1, picked: false });
    assert.equal(rowCand.kind, "candidates");
    assert.deepEqual(rowCand.candidates, [1, 2, 3, 4, 5].map((cardId, i) => ({ cardId, distance: 11 + i, artId: null })));
    assert.equal(rowCand.cellIndex, 4);
    assert.equal(rowUnrec.kind, "unrecognized");
    assert.equal(rowUnrec.cellIndex, 5);
    assert.equal(assigned, 4);
    assert.equal(filled, 6);
    assert.deepEqual(table.zones.extra.rows, [{ kind: "card", cardId: 999, artId: null, count: 1, picked: false }]);
    assert.deepEqual(table.tiers, { confirmed: 5, candidates: 1, unrecognized: 1 });
    assert.deepEqual(table.totals, { main: 4, extra: 1 });
  });

  it("候选点选并入已有卡行：份数 +1、标记手选、候选行消失", () => {
    const deck = deckOf([
      cell("main", confirmed(483)),
      cell("main", confirmed(483)),
      cell("main", confirmed(483)),
      cell("main", candidates([483, 2, 3, 4, 5])),
    ]);
    const overrides: ConfirmOverrides = new Map([[3, 483]]);
    const table = buildConfirmTable(deck, overrides);

    assert.deepEqual(table.zones.main.rows, [{ kind: "card", cardId: 483, artId: null, count: 4, picked: true }]);
    assert.equal(table.zones.main.assigned, 4);
    assert.deepEqual(table.tiers, { confirmed: 4, candidates: 0, unrecognized: 0 });
    assert.deepEqual(table.totals, { main: 4, extra: 0 });
  });

  it("搜索替换未识别格：换成已有卡并入原行，换成新卡按格位顺序追加新行", () => {
    const deck = deckOf([
      cell("main", confirmed(483)),
      cell("main", UNRECOGNIZED),
      cell("main", UNRECOGNIZED),
      cell("main", confirmed(41546)),
    ]);
    // 一格换成已有的 483，另一格换成库里的新卡 41142661
    const overrides: ConfirmOverrides = new Map([
      [1, 483],
      [2, 41142661],
    ]);
    const table = buildConfirmTable(deck, overrides);

    assert.deepEqual(table.zones.main.rows, [
      { kind: "card", cardId: 483, artId: null, count: 2, picked: true },
      { kind: "card", cardId: 41142661, artId: null, count: 1, picked: true },
      { kind: "card", cardId: 41546, artId: null, count: 1, picked: false },
    ]);
    assert.deepEqual(table.tiers, { confirmed: 4, candidates: 0, unrecognized: 0 });
  });

  it("纯机器确认的行不标手选；混合行只要有一格手选就标手选", () => {
    const deck = deckOf([
      cell("main", confirmed(483)),
      cell("main", candidates([483, 2, 3, 4, 5])),
      cell("extra", confirmed(999)),
      cell("extra", UNRECOGNIZED),
    ]);
    const overrides: ConfirmOverrides = new Map([
      [1, 483],
      [3, 777],
    ]);
    const table = buildConfirmTable(deck, overrides);
    assert.deepEqual(table.zones.main.rows, [{ kind: "card", cardId: 483, artId: null, count: 2, picked: true }]);
    assert.deepEqual(table.zones.extra.rows, [
      { kind: "card", cardId: 999, artId: null, count: 1, picked: false },
      { kind: "card", cardId: 777, artId: null, count: 1, picked: true },
    ]);
  });

  it("异画确认格的 artId 进卡行（行内首条非 null）；手选格不带 artId", () => {
    const deck = deckOf([
      cell("main", confirmed(483)), // 主图命中：artId null
      cell("main", { tier: "confirmed", cardId: 483, distance: 6, artId: 14558128 }),
      cell("main", candidates([483, 2, 3, 4, 5])), // 手选 483：覆盖只记卡号
      cell("main", { tier: "confirmed", cardId: 41546, distance: 5, artId: 41546846 }),
    ]);
    const overrides: ConfirmOverrides = new Map([[2, 483]]);
    const table = buildConfirmTable(deck, overrides);
    assert.deepEqual(table.zones.main.rows, [
      { kind: "card", cardId: 483, artId: 14558128, count: 3, picked: true },
      { kind: "card", cardId: 41546, artId: 41546846, count: 1, picked: false },
    ]);
  });

  it("空区输出空行列表，不影响另一区；未知格位下标的覆盖被忽略", () => {
    const deck = deckOf([cell("main", confirmed(483))]);
    const overrides: ConfirmOverrides = new Map([
      [99, 1],
      [0, 483],
    ]);
    const table = buildConfirmTable(deck, overrides);
    assert.deepEqual(table.zones.extra, { zone: "extra", rows: [], assigned: 0, filled: 0 });
    assert.deepEqual(table.zones.main.rows, [{ kind: "card", cardId: 483, artId: null, count: 1, picked: true }]);
    assert.deepEqual(table.totals, { main: 1, extra: 0 });
  });

  it("zonesFromConfirmTable：已定卡行按份数展开，候选 / 未识别格不进卡组，侧卡组恒空", () => {
    const deck = deckOf([
      cell("main", confirmed(483)),
      cell("main", confirmed(483)),
      cell("main", confirmed(41546)),
      cell("main", candidates([1, 2, 3, 4, 5])),
      cell("main", UNRECOGNIZED),
      cell("extra", confirmed(999)),
      cell("extra", candidates([888, 2, 3, 4, 5])),
    ]);
    const table = buildConfirmTable(deck, new Map([[3, 41142661]]));
    // 换上的新卡按格位顺序追加在 41546 之后（与 3.3「新卡追加新行」语义一致）
    assert.deepEqual(zonesFromConfirmTable(table), {
      main: [483, 483, 41546, 41142661],
      extra: [999],
      side: [],
    });
  });
});

describe("highlightCellIndexes", () => {
  it("带格位的选择只高亮那一格，同卡的其他格不亮", () => {
    const deck = deckOf([cell("main", confirmed(483)), cell("main", confirmed(483))]);
    const hits = highlightCellIndexes(deck, new Map(), { cardId: 483, cellIndex: 1 });
    assert.deepEqual([...hits], [1]);
  });

  it("只带卡号的选择高亮该卡的确认格与手选格；被改到别的卡的格跟新卡走", () => {
    const deck = deckOf([
      cell("main", confirmed(483)), // 0：确认格 → 亮
      cell("main", confirmed(483)), // 1：被手选改到 999 → 对 483 不亮
      cell("main", candidates([483, 2, 3, 4, 5])), // 2：候选格没定卡 → 不亮
      cell("main", UNRECOGNIZED), // 3：手选成 483 → 亮
    ]);
    const overrides: ConfirmOverrides = new Map([
      [1, 999],
      [3, 483],
    ]);
    const hits = highlightCellIndexes(deck, overrides, { cardId: 483 });
    assert.deepEqual([...hits], [0, 3]);
    assert.deepEqual([...highlightCellIndexes(deck, overrides, { cardId: 999 })], [1]);
  });

  it("卡号没有任何格时返回空集", () => {
    const deck = deckOf([cell("main", confirmed(483))]);
    assert.equal(highlightCellIndexes(deck, new Map(), { cardId: 1 }).size, 0);
  });
});
