import assert from "node:assert/strict";
import { test } from "node:test";
import { addCard } from "./model.ts";
import { createDeckStore } from "./store.ts";
import type { Deck } from "./types.ts";
import { CURRENT_DECK_KEY, DECKS_KEY, createDeckStorage } from "../storage/decks.ts";
import type { StorageLike } from "../storage/decks.ts";

const DRAGON = 89631139;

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

test("空存储初始化：自动建一副空白卡组、设为当前并持久化", () => {
  const { storage, map } = mapStorage();
  const store = createDeckStorage(storage);
  const deckStore = createDeckStore(store);
  const state = deckStore.getState();
  assert.equal(state.decks.length, 1);
  assert.equal(state.decks[0].name, "新卡组");
  assert.equal(state.currentDeckId, state.decks[0].id);
  assert.equal(state.reset, false);
  assert.ok(map.has(DECKS_KEY), "初始化后即持久化");
  assert.equal(map.get(CURRENT_DECK_KEY), state.decks[0].id);
});

test("新建卡组：追加到列表末尾并设为当前", () => {
  const deckStore = createDeckStore(createDeckStorage(mapStorage().storage));
  deckStore.newDeck();
  const state = deckStore.getState();
  assert.equal(state.decks.length, 2);
  assert.equal(state.currentDeckId, state.decks[1].id);
});

test("切换当前卡组", () => {
  const deckStore = createDeckStore(createDeckStorage(mapStorage().storage));
  const firstId = deckStore.getState().decks[0].id;
  deckStore.newDeck();
  deckStore.switchTo(firstId);
  assert.equal(deckStore.getState().currentDeckId, firstId);
});

test("重命名：新名称立即出现在列表与当前卡组上，并已持久化", () => {
  const { storage, map } = mapStorage();
  const deckStore = createDeckStore(createDeckStorage(storage));
  const id = deckStore.getState().decks[0].id;
  deckStore.rename(id, "竞技龙链");
  const state = deckStore.getState();
  assert.equal(state.decks[0].name, "竞技龙链");
  assert.ok(map.get(DECKS_KEY)?.includes("竞技龙链"), "新名称已写进存储");
});

test("删除非当前卡组：当前不变，列表少一副", () => {
  const deckStore = createDeckStore(createDeckStorage(mapStorage().storage));
  const firstId = deckStore.getState().decks[0].id;
  deckStore.newDeck();
  deckStore.remove(firstId);
  const state = deckStore.getState();
  assert.equal(state.decks.length, 1);
  assert.notEqual(state.currentDeckId, firstId);
});

test("删除当前卡组（中间）：切换到原位置之后的那副", () => {
  const deckStore = createDeckStore(createDeckStorage(mapStorage().storage));
  const [a] = deckStore.getState().decks;
  deckStore.newDeck(); // b
  deckStore.newDeck(); // c
  deckStore.switchTo(a.id);
  deckStore.remove(a.id);
  const state = deckStore.getState();
  assert.equal(state.decks.length, 2);
  assert.equal(state.currentDeckId, state.decks[0].id, "b 顶到被删位置，成为下一副");
});

test("删除当前卡组（最后一副）：回到新的最后一副", () => {
  const deckStore = createDeckStore(createDeckStorage(mapStorage().storage));
  const firstId = deckStore.getState().decks[0].id;
  deckStore.newDeck();
  const currentId = deckStore.getState().currentDeckId;
  assert.ok(currentId !== null);
  deckStore.remove(currentId);
  assert.equal(deckStore.getState().currentDeckId, firstId);
});

test("删除最后一副卡组：自动新建空白卡组作为当前", () => {
  const { storage, map } = mapStorage();
  const deckStore = createDeckStore(createDeckStorage(storage));
  const [only] = deckStore.getState().decks;
  const seeded: Deck = { ...only, main: [DRAGON] };
  deckStore.updateCurrent(() => seeded);
  deckStore.remove(seeded.id);
  const state = deckStore.getState();
  assert.equal(state.decks.length, 1);
  assert.equal(state.decks[0].name, "新卡组");
  assert.deepEqual([...state.decks[0].main], []);
  assert.equal(state.currentDeckId, state.decks[0].id);
  assert.ok(map.has(DECKS_KEY));
});

test("updateCurrent：编辑当前卡组并持久化", () => {
  const { storage, map } = mapStorage();
  const deckStore = createDeckStore(createDeckStorage(storage));
  deckStore.updateCurrent((deck) => addCard(deck, "main", DRAGON));
  const current = deckStore.getState().decks.find((deck) => deck.id === deckStore.getState().currentDeckId);
  assert.deepEqual([...current?.main ?? []], [DRAGON]);
  assert.ok(map.get(DECKS_KEY)?.includes(String(DRAGON)));
});

test("subscribe：每次变更通知订阅者", () => {
  const deckStore = createDeckStore(createDeckStorage(mapStorage().storage));
  let notices = 0;
  const unsubscribe = deckStore.subscribe(() => {
    notices += 1;
  });
  deckStore.newDeck();
  assert.equal(notices, 1);
  unsubscribe();
  deckStore.newDeck();
  assert.equal(notices, 1, "退订后不再通知");
});

test("损坏存储启动：置 reset、以空白卡组开始", () => {
  const deckStore = createDeckStore(createDeckStorage(mapStorage({ [DECKS_KEY]: "broken" }).storage));
  const state = deckStore.getState();
  assert.equal(state.reset, true);
  assert.equal(state.decks.length, 1);
  assert.equal(state.decks[0].name, "新卡组");
});

test("存储不可用启动：memoryOnly，编辑仍然生效", () => {
  const deckStore = createDeckStore(createDeckStorage(throwingStorage()));
  assert.equal(deckStore.getState().memoryOnly, true);
  deckStore.newDeck();
  assert.equal(deckStore.getState().decks.length, 2);
});

test("importDeck：以给定内容新建卡组并设为当前，原卡组保留且已持久化", () => {
  const { storage, map } = mapStorage();
  const deckStore = createDeckStore(createDeckStorage(storage));
  const originalId = deckStore.getState().decks[0].id;
  deckStore.importDeck({ main: [DRAGON, 12345678], extra: [23995346], side: [] }, "分享复制");
  const state = deckStore.getState();
  assert.equal(state.decks.length, 2);
  assert.equal(state.decks[0].id, originalId);
  const current = state.decks.find((deck) => deck.id === state.currentDeckId);
  assert.equal(current?.name, "分享复制");
  assert.deepEqual([...current?.main ?? []], [DRAGON, 12345678]);
  assert.ok(map.get(DECKS_KEY)?.includes("分享复制"));
});

test("duplicateCurrent：以当前卡组为模板复制出新卡组并设为当前，原卡组不变", () => {
  const { storage, map } = mapStorage();
  const deckStore = createDeckStore(createDeckStorage(storage));
  deckStore.importDeck({ main: [DRAGON, DRAGON], extra: [23995346], side: [5318639] }, "原始卡组");
  const before = deckStore.getState();
  const original = before.decks.find((deck) => deck.id === before.currentDeckId);
  deckStore.duplicateCurrent();
  const state = deckStore.getState();
  assert.equal(state.decks.length, before.decks.length + 1);
  const copy = state.decks.find((deck) => deck.id === state.currentDeckId);
  assert.ok(copy && original);
  assert.equal(copy.id !== original.id, true, "副本是新的卡组");
  assert.equal(copy.name, `${original.name} 副本`);
  assert.deepEqual([...copy.main], [...original.main]);
  assert.deepEqual([...copy.extra], [...original.extra]);
  assert.deepEqual([...copy.side], [...original.side]);
  // 原卡组内容与当前标记不变的部分：仍在列表里
  assert.ok(state.decks.some((deck) => deck.id === original.id));
  assert.ok(map.get(DECKS_KEY)?.includes("原始卡组 副本"));
});

test("快照引用稳定：两次 getState 之间无变更时是同一对象", () => {
  const deckStore = createDeckStore(createDeckStorage(mapStorage().storage));
  const before = deckStore.getState();
  assert.equal(deckStore.getState(), before);
  deckStore.newDeck();
  assert.notEqual(deckStore.getState(), before);
});
