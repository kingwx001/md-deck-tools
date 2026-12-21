import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addCard,
  changeCount,
  clearDeck,
  createDeck,
  duplicateDeck,
  groupCards,
  removeCard,
  renameDeck,
  replaceAll,
  replaceZones,
} from "./model.ts";

const DRAGON = 89631139;
const GIRL = 38033121;
const WARRIOR = 69633783;
const GOLEM = 38517737;

test("createDeck：空白卡组，名称默认「新卡组」，id 唯一", () => {
  const deck = createDeck();
  assert.equal(deck.name, "新卡组");
  assert.deepEqual([...deck.main], []);
  assert.deepEqual([...deck.extra], []);
  assert.deepEqual([...deck.side], []);
  assert.ok(deck.id.length > 0);
  assert.equal(typeof deck.updatedAt, "number");
  assert.notEqual(createDeck().id, deck.id);
});

test("表示同名多张：主卡组长度为 3，该卡计数为 3", () => {
  let deck = createDeck();
  deck = addCard(deck, "main", DRAGON);
  deck = addCard(deck, "main", DRAGON);
  deck = addCard(deck, "main", DRAGON);
  assert.equal(deck.main.length, 3);
  assert.deepEqual(groupCards(deck.main), [{ id: DRAGON, count: 3 }]);
});

test("从搜索结果加卡：追加到区域末尾，不改原卡组", () => {
  const before = createDeck();
  const next = addCard(before, "main", DRAGON);
  assert.deepEqual([...before.main], []);
  assert.deepEqual([...next.main], [DRAGON]);
  const again = addCard(next, "main", GIRL);
  assert.deepEqual([...again.main], [DRAGON, GIRL]);
});

test("额外卡组的卡只进入额外卡组，主卡组与侧卡组不变", () => {
  let deck = createDeck();
  deck = addCard(deck, "extra", WARRIOR);
  assert.deepEqual([...deck.extra], [WARRIOR]);
  assert.deepEqual([...deck.main], []);
  assert.deepEqual([...deck.side], []);
  deck = addCard(deck, "side", DRAGON);
  assert.deepEqual([...deck.side], [DRAGON]);
  assert.deepEqual([...deck.extra], [WARRIOR]);
});

test("加 1 与减 1：先减后加回到原计数", () => {
  let deck = createDeck();
  deck = addCard(deck, "main", DRAGON);
  deck = addCard(deck, "main", DRAGON);
  deck = changeCount(deck, "main", DRAGON, -1);
  assert.equal(deck.main.length, 1);
  deck = changeCount(deck, "main", DRAGON, 1);
  assert.equal(deck.main.length, 2);
});

test("减到零时移除：该卡从区域消失，区域张数减 1", () => {
  let deck = createDeck();
  deck = addCard(deck, "main", DRAGON);
  deck = addCard(deck, "main", GIRL);
  deck = changeCount(deck, "main", DRAGON, -1);
  assert.deepEqual([...deck.main], [GIRL]);
  deck = changeCount(deck, "main", DRAGON, -1);
  assert.deepEqual([...deck.main], [GIRL], "没有这张卡时减 1 不变");
});

test("删除全部份数：3 张全部移除，其他卡不受影响", () => {
  let deck = createDeck();
  deck = addCard(deck, "main", DRAGON);
  deck = addCard(deck, "main", GIRL);
  deck = addCard(deck, "main", DRAGON);
  deck = addCard(deck, "main", DRAGON);
  deck = removeCard(deck, "main", DRAGON);
  assert.deepEqual([...deck.main], [GIRL]);
  assert.equal(removeCard(deck, "main", GOLEM), deck, "没有这张卡时原样返回");
});

test("替换：卡 A 消失，卡 B 增加相同张数，其余卡及其顺序不变", () => {
  let deck = createDeck();
  deck = addCard(deck, "main", DRAGON);
  deck = addCard(deck, "main", GIRL);
  deck = addCard(deck, "main", DRAGON);
  deck = replaceAll(deck, "main", DRAGON, GOLEM);
  // 卡 B 出现在卡 A 首次出现的位置
  assert.deepEqual([...deck.main], [GOLEM, GOLEM, GIRL]);
  assert.equal(replaceAll(deck, "main", WARRIOR, GOLEM), deck, "没有要替换的卡时原样返回");
  assert.equal(replaceAll(deck, "main", GOLEM, GOLEM), deck, "替换成自己不变");
});

test("清空：三个区域都为空，名称与标识保留", () => {
  let deck = createDeck();
  deck = addCard(deck, "main", DRAGON);
  deck = addCard(deck, "extra", WARRIOR);
  deck = addCard(deck, "side", GIRL);
  const cleared = clearDeck(deck);
  assert.deepEqual([...cleared.main], []);
  assert.deepEqual([...cleared.extra], []);
  assert.deepEqual([...cleared.side], []);
  assert.equal(cleared.name, deck.name);
  assert.equal(cleared.id, deck.id);
});

test("复制卡组：名称加「副本」，三个区域相同，新的标识", () => {
  let deck = createDeck("竞技龙链");
  deck = addCard(deck, "main", DRAGON);
  deck = addCard(deck, "extra", WARRIOR);
  deck = addCard(deck, "side", GIRL);
  const copy = duplicateDeck(deck);
  assert.equal(copy.name, "竞技龙链 副本");
  assert.deepEqual([...copy.main], [...deck.main]);
  assert.deepEqual([...copy.extra], [...deck.extra]);
  assert.deepEqual([...copy.side], [...deck.side]);
  assert.notEqual(copy.id, deck.id);
});

test("超出上限时仍可操作：第 4 张同名卡照常加入，模型不拦", () => {
  let deck = createDeck();
  for (let i = 0; i < 4; i++) deck = addCard(deck, "main", DRAGON);
  assert.equal(deck.main.length, 4);
  assert.deepEqual(groupCards(deck.main), [{ id: DRAGON, count: 4 }]);
});

test("groupCards：同名合并、按首次出现位置排序", () => {
  assert.deepEqual(groupCards([DRAGON, GIRL, DRAGON]), [
    { id: DRAGON, count: 2 },
    { id: GIRL, count: 1 },
  ]);
  assert.deepEqual(groupCards([]), []);
});

test("每次编辑都更新 updatedAt；无变化的操作原样返回、不动它", () => {
  let deck = createDeck();
  deck = addCard(deck, "main", DRAGON);
  const counted = deck.updatedAt;
  deck = changeCount(deck, "main", WARRIOR, -1); // WARRIOR 不在主卡组，无变化
  assert.equal(deck.updatedAt, counted);
  deck = renameDeck(deck, "改个名");
  assert.equal(deck.name, "改个名");
  assert.ok(deck.updatedAt >= counted);
});

test("导入替换三区：保留卡组 id 与未知卡号；可选改名；不改原对象", () => {
  let deck = createDeck("旧名字");
  deck = addCard(deck, "main", DRAGON);
  const zones = { main: [12345678, 12345678], extra: [GOLEM], side: [] };
  const imported = replaceZones(deck, zones, "青眼");
  assert.equal(imported.id, deck.id);
  assert.equal(imported.name, "青眼");
  assert.deepEqual([...imported.main], [12345678, 12345678], "卡片库外的卡号不按卡片库过滤");
  assert.deepEqual([...imported.extra], [GOLEM]);
  assert.deepEqual([...imported.side], []);
  assert.deepEqual([...deck.main], [DRAGON], "原对象不变");

  const unnamed = replaceZones(imported, { main: [], extra: [], side: [] });
  assert.equal(unnamed.name, "青眼", "粘贴导入未传名称时保留当前名称");
});
