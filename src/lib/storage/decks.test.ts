import assert from "node:assert/strict";
import { test } from "node:test";
import { createDeck } from "../deck/model.ts";
import type { Deck } from "../deck/types.ts";
import { CURRENT_DECK_KEY, DECKS_KEY, createDeckStorage } from "./decks.ts";
import type { StorageLike } from "./decks.ts";

/** 基于 Map 的正常 storage 桩，测试里能持有 Map 本身核对写入内容 */
function mapStorage(entries: Record<string, string> = {}): { storage: StorageLike; map: Map<string, string> } {
  const map = new Map(Object.entries(entries));
  return {
    map,
    storage: {
      getItem: (key) => map.get(key) ?? null,
      setItem: (key, value) => {
        map.set(key, value);
      },
    },
  };
}

const throwingStorage = (): StorageLike => ({
  getItem: () => {
    throw new Error("storage disabled");
  },
  setItem: () => {
    throw new Error("storage disabled");
  },
});

function sampleDecks(): Deck[] {
  const a = createDeck("竞技龙链");
  const b = { ...createDeck("注入卡组"), main: [89631139], extra: [], side: [] };
  return [a, b];
}

test("版本化 key：mdt:decks:v1 与 mdt:current-deck:v1", () => {
  assert.equal(DECKS_KEY, "mdt:decks:v1");
  assert.equal(CURRENT_DECK_KEY, "mdt:current-deck:v1");
});

test("数据缺失：空列表启动，不算损坏", () => {
  const { storage } = mapStorage();
  const result = createDeckStorage(storage).load();
  assert.deepEqual([...result.decks], []);
  assert.equal(result.currentDeckId, null);
  assert.equal(result.reset, false);
  assert.equal(createDeckStorage(storage).memoryOnly, false);
});

test("刷新后恢复：保存的卡组与当前卡组标识原样读回，写入的是约定 key", () => {
  const { storage, map } = mapStorage();
  const decks = sampleDecks();
  const store = createDeckStorage(storage);
  store.save(decks, decks[0].id);
  assert.ok(map.has(DECKS_KEY), "卡组列表写入 mdt:decks:v1");
  assert.equal(map.get(CURRENT_DECK_KEY), decks[0].id);
  const result = store.load();
  assert.deepEqual(result.decks.map((deck) => ({ ...deck })), decks.map((deck) => ({ ...deck })));
  assert.equal(result.currentDeckId, decks[0].id);
  assert.equal(result.reset, false);
});

test("数据损坏：解不出 JSON → 空白启动并提示重置", () => {
  const { storage } = mapStorage({ [DECKS_KEY]: "not json at all" });
  const result = createDeckStorage(storage).load();
  assert.deepEqual([...result.decks], []);
  assert.equal(result.reset, true);
});

test("版本不受支持 → 空白启动并提示重置", () => {
  const { storage } = mapStorage({
    [DECKS_KEY]: JSON.stringify({ version: 99, decks: sampleDecks() }),
  });
  const result = createDeckStorage(storage).load();
  assert.equal(result.reset, true);
  assert.deepEqual([...result.decks], []);
});

test("结构不对 → 整体丢弃并提示重置（decks 非数组 / 条目缺字段 / 卡号非整数）", () => {
  const cases: string[] = [
    JSON.stringify({ version: 1, decks: "nope" }),
    JSON.stringify({ version: 1, decks: [{ id: 1, name: "x", main: [], extra: [], side: [], updatedAt: 1 }] }),
    JSON.stringify({ version: 1, decks: [{ id: "a", name: "x", main: [1.5], extra: [], side: [], updatedAt: 1 }] }),
    JSON.stringify({ version: 1, decks: [{ id: "a", name: "x", main: [], extra: [], side: [] }] }),
  ];
  for (const raw of cases) {
    const { storage } = mapStorage({ [DECKS_KEY]: raw });
    const result = createDeckStorage(storage).load();
    assert.equal(result.reset, true, `应判定损坏：${raw}`);
    assert.deepEqual([...result.decks], []);
  }
});

test("当前卡组标识缺失 → null，由上层回退到第一副卡组", () => {
  const decks = sampleDecks();
  const { storage } = mapStorage({ [DECKS_KEY]: JSON.stringify({ version: 1, decks }) });
  const result = createDeckStorage(storage).load();
  assert.equal(result.currentDeckId, null);
  assert.equal(result.reset, false);
});

test("存储不可用（读取抛异常）：正常启动，降级内存", () => {
  const store = createDeckStorage(throwingStorage());
  const result = store.load();
  assert.deepEqual([...result.decks], []);
  assert.equal(result.reset, false);
  assert.equal(store.memoryOnly, true);
});

test("存储不可用（保存抛异常）：编辑操作生效，数据保留在内存", () => {
  const store = createDeckStorage(throwingStorage());
  store.load(); // 启动
  const decks = sampleDecks();
  store.save(decks, decks[0].id); // setItem 抛异常，但不影响本次编辑生效
  assert.equal(store.memoryOnly, true);
  const result = store.load();
  assert.deepEqual(result.decks.map((deck) => ({ ...deck })), decks.map((deck) => ({ ...deck })));
  assert.equal(result.currentDeckId, decks[0].id);
});

test("localStorage 不存在（被禁用）：同样降级内存", () => {
  const store = createDeckStorage(null);
  assert.equal(store.memoryOnly, true);
  const decks = sampleDecks();
  store.save(decks, decks[1].id);
  const result = store.load();
  assert.deepEqual(result.decks.map((deck) => ({ ...deck })), decks.map((deck) => ({ ...deck })));
  assert.equal(result.currentDeckId, decks[1].id);
});
