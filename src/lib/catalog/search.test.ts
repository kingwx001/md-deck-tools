import assert from "node:assert/strict";
import { test } from "node:test";
import type { CatalogCard } from "./types.ts";
import type { Catalog } from "./load.ts";
import { searchCards, SEARCH_LIMIT, type SearchResult } from "./search.ts";

/** 造一张卡：md 缺省为不在 MD 卡池 */
function card(id: number, name: string, md: CatalogCard["md"] = null): CatalogCard {
  return { id, name, type: "Effect Monster", extra: false, konamiId: null, md };
}

function catalogOf(cards: CatalogCard[]): Catalog {
  return {
    cards,
    cardsById: new Map(cards.map((c) => [c.id, c] as const)),
    cardsByKonamiId: new Map(cards.flatMap((c) => (c.konamiId === null ? [] : [[c.konamiId, c] as const]))),
    mdCount: cards.reduce((count, c) => (c.md !== null ? count + 1 : count), 0),
    banlist: { source: "master-duel", date: "2026-01-01", limits: {} },
  };
}

function ids(result: SearchResult): number[] {
  return result.items.map((c) => c.id);
}

/** 固定样例：青眼 + 黑魔两族 + 两张不在 MD 卡池的卡 */
const FIXTURE = catalogOf([
  card(89631139, "Blue-Eyes White Dragon", { rarity: "UR", nameJa: "青眼の白龍", nameZh: "青眼白龙" }),
  card(38033121, "Dark Magician Girl", { rarity: "UR", nameJa: "ブラック・マジシャン・ガール", nameZh: "黑魔术少女" }),
  card(46986414, "Dark Magician", { rarity: "UR", nameJa: "ブラック・マジシャン", nameZh: "黑魔术师" }),
  card(51193647, "Maiden of the Aqua"),
  card(99900111, "The Dark Magician"),
]);

test("中文名搜索：青眼白龙 命中 89631139", () => {
  const result = searchCards(FIXTURE, "青眼白龙");
  assert.deepEqual(ids(result), [89631139]);
  assert.equal(result.total, 1);
  assert.equal(result.truncated, false);
});

test("卡号精确搜索：89631139 的第一条就是该卡", () => {
  const result = searchCards(FIXTURE, "89631139");
  assert.equal(result.items[0]?.id, 89631139);
  // 卡号命中不影响其余匹配（英文名里没有数字，这里只有一条）
  assert.equal(result.total, 1);
});

test("英文名大小写不敏感：blue-eyes white 前缀命中", () => {
  const result = searchCards(FIXTURE, "blue-eyes white");
  assert.ok(ids(result).includes(89631139), "结果应包含 Blue-Eyes White Dragon");
  const resultUpper = searchCards(FIXTURE, "BLUE-EYES WHITE DRAGON");
  assert.equal(ids(resultUpper)[0], 89631139);
});

test("全半角与首尾空白被抹平：全角字母、全角数字、两端空白", () => {
  const fullWidthLetters = searchCards(FIXTURE, "ＢＬＵＥ-ＥＹＥＳ　ＷＨＩＴＥ");
  assert.ok(ids(fullWidthLetters).includes(89631139));
  const fullWidthDigits = searchCards(FIXTURE, "８９６３１１３９");
  assert.equal(ids(fullWidthDigits)[0], 89631139);
  const padded = searchCards(FIXTURE, "　 青眼白龙 　");
  assert.deepEqual(ids(padded), [89631139]);
});

test("日文名搜索：青眼の白龍 完全命中", () => {
  const result = searchCards(FIXTURE, "青眼の白龍");
  assert.deepEqual(ids(result), [89631139]);
});

test("空查询（含纯空白）不返回结果", () => {
  for (const query of ["", "   ", "　"]) {
    const result = searchCards(FIXTURE, query);
    assert.deepEqual(result, { items: [], total: 0, truncated: false });
  }
});

test("相关度排序：完全 > 前缀 > 包含；卡号精确压过名称完全", () => {
  // dark magician：Dark Magician 完全、Dark Magician Girl 前缀、The Dark Magician 包含（不在 MD）
  const dark = searchCards(FIXTURE, "dark magician", { onlyMd: false });
  assert.deepEqual(ids(dark), [46986414, 38033121, 99900111]);

  // 卡号 30012345 精确的卡排在英文名恰好是 30012345 的卡前面
  const mixed = catalogOf([
    card(99988877, "30012345", { rarity: "R", nameJa: null, nameZh: null }),
    card(30012345, "Something Else", { rarity: "R", nameJa: null, nameZh: null }),
  ]);
  assert.deepEqual(ids(searchCards(mixed, "30012345")), [30012345, 99988877]);
});

test("默认仅 MD 卡池；显示全部后不在 MD 的卡出现", () => {
  const dragon = searchCards(FIXTURE, "青眼");
  assert.deepEqual(ids(dragon), [89631139]);

  // maiden：Maiden of the Aqua 不在 MD，默认搜不到
  assert.deepEqual(ids(searchCards(FIXTURE, "maiden")), []);
  // 显示全部：出现，但排在同等相关度的卡里靠后。三张卡对 magician 都是「包含」级：
  // 两张 MD 卡同级，按稳定排序保持卡号升序（38033121 < 46986414），不在 MD 的排最后
  const magician = searchCards(FIXTURE, "magician", { onlyMd: false });
  assert.deepEqual(ids(magician), [38033121, 46986414, 99900111]);
});

test("同等相关度时 MD 卡池内的卡排在前面", () => {
  const mixed = catalogOf([
    card(2002, "Warrior Y"),
    card(2001, "Warrior X", { rarity: "R", nameJa: null, nameZh: null }),
  ]);
  // 都是前缀匹配：MD 卡在前；输入顺序（卡号降序）不影响
  assert.deepEqual(ids(searchCards(mixed, "warrior", { onlyMd: false })), [2001, 2002]);
});

test("超过 60 条时只返回相关度最高的 60 条，total 仍报告全部匹配", () => {
  const many = catalogOf(
    Array.from({ length: 70 }, (_, i) =>
      card(900000000 + i, `Test Card ${String(i).padStart(3, "0")}`, { rarity: "N", nameJa: null, nameZh: null }),
    ),
  );
  const result = searchCards(many, "test card");
  assert.equal(result.items.length, SEARCH_LIMIT);
  assert.equal(SEARCH_LIMIT, 60);
  assert.equal(result.total, 70);
  assert.equal(result.truncated, true);
  // 稳定排序：截断保留的是卡号最小的前 60 张
  assert.equal(result.items[0]?.id, 900000000);
  assert.equal(result.items[59]?.id, 900000059);

  const limited = searchCards(many, "test card", { limit: 5 });
  assert.equal(limited.items.length, 5);
  assert.equal(limited.total, 70);
  assert.equal(limited.truncated, true);
});
