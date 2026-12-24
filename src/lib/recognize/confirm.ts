// 结果确认表的纯逻辑（3.3）：把逐格识别结果与用户决定（候选点选 / 搜索替换）聚合成
// 按区分组的确认表行。一格一张复制体：确认档与用户手选格按卡号聚合并展示份数；
// 候选 / 未识别格每格一行，等用户点选或替换后并入上方卡行。
// 与界面解耦，node --test 直接覆盖聚合与覆盖（override）语义。

import type { YdkZones } from "../codec/ydk.ts";
import type { ZoneId } from "./layout.ts";
import type { MatchCandidate } from "./match.ts";
import type { RecognizedDeck } from "./pipeline.ts";

/** 用户决定：deck.cells 下标 → 用户认定的卡号（候选点选或搜索替换） */
export type ConfirmOverrides = ReadonlyMap<number, number>;

/** 确认表的一行：聚合卡行（含份数）或待处理的候选 / 未识别格 */
export type ConfirmRow =
  | {
      kind: "card";
      cardId: number;
      /** 行内首个非空的变体卡图 id（数字 = YGOPRODeck，字符串 = MDM 补充异画），全主图或来自手选时为 null；仅用于展示 */
      artId: number | string | null;
      count: number;
      picked: boolean;
    }
  | { kind: "candidates"; cellIndex: number; candidates: MatchCandidate[] }
  | { kind: "unrecognized"; cellIndex: number };

export type ConfirmZoneTable = {
  zone: ZoneId;
  rows: ConfirmRow[];
  /** 已定卡号的格数（确认档 + 手选），即该区当前可导入的份数 */
  assigned: number;
  /** 该区非空格总数 */
  filled: number;
};

export type ConfirmTable = {
  zones: { main: ConfirmZoneTable; extra: ConfirmZoneTable };
  /** 三档格数按当前用户决定实时统计：点选 / 替换一格就从待处理挪进已确认 */
  tiers: { confirmed: number; candidates: number; unrecognized: number };
  /** 各区已确认份数 */
  totals: { main: number; extra: number };
};

/**
 * 把一格并入卡行：已有行份数 +1 且保持首次出现顺序，新卡号追加在扫描位置。
 * picked 标记「该行有用户手选的格」——界面据此区分手选徽标与机器确认徽标。
 * artId 取行内首个非空值（异画 / 出框展示用），手选格只记卡号、不携带 artId。
 */
function mergeCard(
  rows: ConfirmRow[],
  byCard: Map<number, number>,
  cardId: number,
  artId: number | string | null,
  picked: boolean,
): void {
  const at = byCard.get(cardId);
  if (at === undefined) {
    byCard.set(cardId, rows.length);
    rows.push({ kind: "card", cardId, artId, count: 1, picked });
    return;
  }
  const row = rows[at];
  if (row.kind !== "card") throw new Error(`行 ${at} 应是聚合卡行，实际 ${row.kind}`);
  row.count += 1;
  if (row.artId === null) row.artId = artId;
  row.picked = row.picked || picked;
}

function buildZone(zone: ZoneId, deck: RecognizedDeck, overrides: ConfirmOverrides): ConfirmZoneTable {
  const rows: ConfirmRow[] = [];
  const byCard = new Map<number, number>();
  let assigned = 0;
  let filled = 0;
  deck.cells.forEach((cell, cellIndex) => {
    if (cell.zone !== zone) return;
    filled += 1;
    const pickedCardId = overrides.get(cellIndex);
    if (pickedCardId !== undefined) {
      assigned += 1;
      mergeCard(rows, byCard, pickedCardId, null, true);
    } else if (cell.result.tier === "confirmed") {
      assigned += 1;
      mergeCard(rows, byCard, cell.result.cardId, cell.result.artId, false);
    } else if (cell.result.tier === "candidates") {
      rows.push({ kind: "candidates", cellIndex, candidates: cell.result.candidates });
    } else {
      rows.push({ kind: "unrecognized", cellIndex });
    }
  });
  return { zone, rows, assigned, filled };
}

export function buildConfirmTable(deck: RecognizedDeck, overrides: ConfirmOverrides): ConfirmTable {
  const main = buildZone("main", deck, overrides);
  const extra = buildZone("extra", deck, overrides);
  const tiers = { confirmed: main.assigned + extra.assigned, candidates: 0, unrecognized: 0 };
  for (const zoneTable of [main, extra]) {
    for (const row of zoneTable.rows) {
      if (row.kind === "candidates") tiers.candidates += 1;
      else if (row.kind === "unrecognized") tiers.unrecognized += 1;
    }
  }
  return { zones: { main, extra }, tiers, totals: { main: main.assigned, extra: extra.assigned } };
}

/**
 * 对照图上应高亮的格下标集合（图侧点选联动的纯逻辑）：
 * 带格位的选择（候选 / 未识别格、图上点格）只高亮那一格；
 * 只带卡号的选择（确认卡行、详情面板换选后）高亮该卡的所有格——确认档原样 +
 * 用户手选到这张卡的格；被改到别的卡的格跟新卡走。
 */
export function highlightCellIndexes(
  deck: RecognizedDeck,
  overrides: ConfirmOverrides,
  selected: { cardId: number; cellIndex?: number },
): ReadonlySet<number> {
  if (selected.cellIndex !== undefined) return new Set([selected.cellIndex]);
  const hits = new Set<number>();
  deck.cells.forEach((cell, cellIndex) => {
    const picked = overrides.get(cellIndex);
    if (picked !== undefined) {
      if (picked === selected.cardId) hits.add(cellIndex);
      return;
    }
    if (cell.result.tier === "confirmed" && cell.result.cardId === selected.cardId) hits.add(cellIndex);
  });
  return hits;
}

/** 确认表 → 编辑器的三区卡号数组：已定卡行按份数展开（一格一张复制体），
 * 候选 / 未识别格还没定卡号不进卡组；侧卡组恒空（面板截图里没有侧卡区）。 */
export function zonesFromConfirmTable(table: ConfirmTable): YdkZones {
  const expand = (rows: ConfirmRow[]): number[] => {
    const cards: number[] = [];
    for (const row of rows) {
      if (row.kind !== "card") continue;
      for (let copy = 0; copy < row.count; copy++) cards.push(row.cardId);
    }
    return cards;
  };
  return { main: expand(table.zones.main.rows), extra: expand(table.zones.extra.rows), side: [] };
}
