"use client";

// 卡组列表的 React 接线：模块级单例 store + useSyncExternalStore。
// store 只在浏览器里创建（localStorage 属于浏览器）；服务端渲染用固定快照，
// 水合期间也用同一份快照，挂载后再同步到真实本地数据，避免水合不一致。
import { useSyncExternalStore } from "react";
import { createDeckStore } from "../lib/deck/store.ts";
import type { DeckStore, DecksState } from "../lib/deck/store.ts";
import { createDeckStorage } from "../lib/storage/decks.ts";

const SERVER_STATE: DecksState = { decks: [], currentDeckId: null, reset: false, memoryOnly: false };

let singleton: DeckStore | null = null;

function browserStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    // 访问 localStorage 本身也可能被安全策略拦下
    return null;
  }
}

function getStore(): DeckStore {
  if (singleton === null) {
    const storage = typeof window === "undefined" ? null : browserStorage();
    singleton = createDeckStore(createDeckStorage(storage));
  }
  return singleton;
}

const subscribe = (listener: () => void): (() => void) => getStore().subscribe(listener);
const getSnapshot = (): DecksState => getStore().getState();
const getServerSnapshot = (): DecksState => SERVER_STATE;

export function useDecks(): { state: DecksState; store: DeckStore } {
  const state = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  // 客户端组件的水合渲染已在浏览器里，这里不会再碰到 undefined
  const store = getStore();
  return { state, store };
}
