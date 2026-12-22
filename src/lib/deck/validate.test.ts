import assert from "node:assert/strict";
import { test } from "node:test";
import type { Catalog } from "../catalog/load.ts";
import type { CatalogCard } from "../catalog/types.ts";
import { createDeck } from "./model.ts";
import type { Deck } from "./types.ts";
import { deckProblemText } from "./problem-text.ts";
import { validateDeck } from "./validate.ts";
import type { DeckProblem } from "./validate.ts";

const DRAGON = 89631139; // 在 MD 卡池、无禁限限制
const BANNED = 11111111; // 禁限表 limit 0
const LIMITED1 = 22222222; // 禁限表 limit 1
const LIMITED2 = 33333333; // 禁限表 limit 2
const NONMD = 44444444; // 在卡片库里但不在 MD 卡池
const UNKNOWN = 99999999; // 卡片库里没有的卡号
const FILLER_BASE = 70000000;
const FILLER_COUNT = 80; // 填充卡足够拼出 45+15+15 张互不重复的合法卡组

const zhCard = (id: number, name: string, nameZh: string): CatalogCard => ({
  id,
  name,
  type: "Monster",
  extra: false,
  konamiId: null,
  md: { rarity: "UR", nameJa: null, nameZh },
});

function catalogFixture(): Catalog {
  const cards: CatalogCard[] = [
    zhCard(DRAGON, "Blue-Eyes White Dragon", "青眼白龙"),
    zhCard(BANNED, "Banned Dragon", "被封禁的龙"),
    zhCard(LIMITED1, "Limited One", "限一之龙"),
    zhCard(LIMITED2, "Limited Two", "准限之龙"),
    { id: NONMD, name: "Off-Pool Card", type: "Monster", extra: false, konamiId: null, md: null },
    ...Array.from({ length: FILLER_COUNT }, (_, i) => zhCard(FILLER_BASE + i, `Filler ${i}`, `填充卡${i}`)),
  ];
  return {
    cards,
    cardsById: new Map(cards.map((card) => [card.id, card] as const)),
    cardsByKonamiId: new Map(
      cards.flatMap((card) => (card.konamiId === null ? [] : [[card.konamiId, card] as const])),
    ),
    mdCount: cards.length - 1,
    banlist: { source: "master-duel", date: "2026-01-01", limits: { "11111111": 0, "22222222": 1, "33333333": 2 } },
  };
}

const fillers = (from: number, count: number): number[] =>
  Array.from({ length: count }, (_, i) => FILLER_BASE + from + i);

function deckWith(main: number[], extra: number[] = [], side: number[] = []): Deck {
  return { ...createDeck(), main, extra, side };
}

test("合法卡组：40 张互不重复，无问题，禁限表来源随结果带出", () => {
  const result = validateDeck(deckWith(fillers(0, 40)), catalogFixture());
  assert.deepEqual([...result.problems], []);
  assert.deepEqual(result.banlist, { source: "master-duel", date: "2026-01-01" });
});

test("边界合法：主 45、额外 15、侧 15；同名 3 张也不超", () => {
  const catalog = catalogFixture();
  assert.deepEqual([...validateDeck(deckWith(fillers(0, 45), fillers(45, 15), fillers(60, 15)), catalog).problems], []);
  const three = [DRAGON, DRAGON, DRAGON, ...fillers(0, 37)];
  assert.deepEqual([...validateDeck(deckWith(three), catalog).problems], []);
});

test("主卡组 39 张：指出不足（当前值 39）", () => {
  const result = validateDeck(deckWith(fillers(0, 39)), catalogFixture());
  assert.deepEqual([...result.problems], [{ type: "main-count", count: 39 }]);
});

test("主卡组 46 张：指出超出（当前值 46）", () => {
  const result = validateDeck(deckWith(fillers(0, 46)), catalogFixture());
  assert.deepEqual([...result.problems], [{ type: "main-count", count: 46 }]);
});

test("额外卡组 16 张：超过上限 15", () => {
  const result = validateDeck(deckWith(fillers(0, 40), fillers(40, 16)), catalogFixture());
  assert.deepEqual([...result.problems], [{ type: "zone-over-limit", zone: "extra", count: 16, limit: 15 }]);
});

test("侧卡组 16 张：超过上限 15", () => {
  const result = validateDeck(deckWith(fillers(0, 40), [], fillers(40, 16)), catalogFixture());
  assert.deepEqual([...result.problems], [{ type: "zone-over-limit", zone: "side", count: 16, limit: 15 }]);
});

test("同名卡跨区合计 2+1+1=4：指出合计 4 张、上限 3", () => {
  const main = [DRAGON, DRAGON, ...fillers(0, 38)];
  const result = validateDeck(deckWith(main, [DRAGON], [DRAGON]), catalogFixture());
  assert.deepEqual([...result.problems], [
    { type: "same-card-over-limit", id: DRAGON, name: "青眼白龙", count: 4, limit: 3 },
  ]);
});

test("禁用卡出现即报问题，并标注禁限表来源", () => {
  const result = validateDeck(deckWith([BANNED, ...fillers(0, 39)]), catalogFixture());
  assert.deepEqual([...result.problems], [{ type: "banned", id: BANNED, name: "被封禁的龙" }]);
  assert.equal(result.banlist.source, "master-duel");
});

test("限 1 的卡有 2 张：超过限用上限 1", () => {
  const result = validateDeck(deckWith([LIMITED1, LIMITED1, ...fillers(0, 38)]), catalogFixture());
  assert.deepEqual([...result.problems], [
    { type: "limited-over", id: LIMITED1, name: "限一之龙", count: 2, limit: 1 },
  ]);
});

test("限 2 的卡有 2 张：不超，无问题", () => {
  const result = validateDeck(deckWith([LIMITED2, LIMITED2, ...fillers(0, 38)]), catalogFixture());
  assert.deepEqual([...result.problems], []);
});

test("限 2 的卡有 3 张：超过限用上限 2", () => {
  const result = validateDeck(deckWith([LIMITED2, LIMITED2, LIMITED2, ...fillers(0, 37)]), catalogFixture());
  assert.deepEqual([...result.problems], [
    { type: "limited-over", id: LIMITED2, name: "准限之龙", count: 3, limit: 2 },
  ]);
});

test("不在 MD 卡池：显示名回退到英文名", () => {
  const result = validateDeck(deckWith([NONMD, ...fillers(0, 39)]), catalogFixture());
  assert.deepEqual([...result.problems], [{ type: "not-in-md", id: NONMD, name: "Off-Pool Card" }]);
});

test("未知卡号：不在 MD 卡池且没有名字", () => {
  const result = validateDeck(deckWith([UNKNOWN, ...fillers(0, 39)]), catalogFixture());
  assert.deepEqual([...result.problems], [{ type: "not-in-md", id: UNKNOWN, name: null }]);
});

test("问题顺序确定：区域张数在前，逐卡问题按首次出现顺序", () => {
  // 39 张主卡组，含禁用、限 1×2、未知卡号
  const main = [BANNED, LIMITED1, LIMITED1, UNKNOWN, ...fillers(0, 35)];
  const result = validateDeck(deckWith(main), catalogFixture());
  assert.deepEqual(result.problems.map((problem) => problem.type), [
    "main-count",
    "banned",
    "limited-over",
    "not-in-md",
  ]);
});

test("界面文案与 spec 措辞一致", () => {
  const text = (problem: DeckProblem): string => deckProblemText(problem);
  assert.equal(text({ type: "main-count", count: 39 }), "主卡组 39 张，要求 40–45 张");
  assert.equal(text({ type: "zone-over-limit", zone: "extra", count: 16, limit: 15 }), "额外卡组 16 张，超过上限 15 张");
  assert.equal(
    text({ type: "same-card-over-limit", id: DRAGON, name: "青眼白龙", count: 4, limit: 3 }),
    "青眼白龙合计 4 张，超过上限 3 张",
  );
  assert.equal(text({ type: "banned", id: BANNED, name: "被封禁的龙" }), "被封禁的龙被禁用");
  assert.equal(text({ type: "limited-over", id: LIMITED1, name: "限一之龙", count: 2, limit: 1 }), "限一之龙 2 张，超过限用上限 1 张");
  assert.equal(text({ type: "not-in-md", id: NONMD, name: "Off-Pool Card" }), "Off-Pool Card不在 MD 卡池");
  assert.equal(text({ type: "not-in-md", id: UNKNOWN, name: null }), "未知卡号 99999999 不在 MD 卡池");
});
