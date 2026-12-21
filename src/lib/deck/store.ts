// 卡组列表的应用状态，与框架无关（React 侧经 useSyncExternalStore 接线）：
// 新建 / 切换 / 重命名 / 删除（确认交互由界面负责）。每次变更后立即持久化；
// 删除当前卡组后切换到列表中的下一副；列表被删空时自动新建一副空白卡组。
import { createDeck, duplicateDeck, renameDeck, replaceZones } from "./model.ts";
import type { YdkZones } from "../codec/ydk.ts";
import type { Deck } from "./types.ts";
import type { DeckStorage } from "../storage/decks.ts";

export type DecksState = {
  decks: readonly Deck[];
  currentDeckId: string | null;
  /** 载入时原有数据损坏被丢弃（界面提示「本地数据已重置」） */
  reset: boolean;
  /** 存储不可用，本次只存在内存（界面提示不会持久化） */
  memoryOnly: boolean;
};

export type DeckStore = {
  getState(): DecksState;
  subscribe(listener: () => void): () => void;
  /** 新建空白卡组并设为当前 */
  newDeck(): void;
  /** 用给定三区内容新建一副卡组并设为当前（查看页「复制到编辑器」） */
  importDeck(zones: YdkZones, name?: string): void;
  switchTo(id: string): void;
  rename(id: string, name: string): void;
  remove(id: string): void;
  /** 以当前卡组为模板复制出新卡组并设为当前（「复制卡组」工具栏按钮） */
  duplicateCurrent(): void;
  /** 对当前卡组应用一次编辑操作（加卡、清空等，传入的函数须是不可变更新） */
  updateCurrent(update: (deck: Deck) => Deck): void;
};

export function createDeckStore(storage: DeckStorage): DeckStore {
  const loaded = storage.load();
  let decks: Deck[] = [...loaded.decks];
  let currentDeckId = loaded.currentDeckId ?? decks[0]?.id ?? null;
  const reset = loaded.reset;
  if (decks.length === 0) {
    const blank = createDeck();
    decks = [blank];
    currentDeckId = blank.id;
  }

  // 快照对象在两次变更之间保持同一引用，供 useSyncExternalStore 做 Object.is 比较
  persist(); // 空列表自动建的空白卡组也要落进存储，刷新后才恢复得出来
  let snapshot: DecksState = build();
  const listeners = new Set<() => void>();

  function build(): DecksState {
    return { decks, currentDeckId, reset, memoryOnly: storage.memoryOnly };
  }
  function persist(): void {
    if (currentDeckId !== null) storage.save(decks, currentDeckId);
  }
  function emit(): void {
    for (const listener of listeners) listener();
  }
  function commit(nextDecks: readonly Deck[], nextCurrentId: string): void {
    decks = [...nextDecks];
    currentDeckId = nextCurrentId;
    persist();
    snapshot = build();
    emit();
  }
  const indexOf = (id: string): number => decks.findIndex((deck) => deck.id === id);

  return {
    getState: () => snapshot,
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    newDeck(): void {
      const deck = createDeck();
      commit([...decks, deck], deck.id);
    },
    importDeck(zones: YdkZones, name?: string): void {
      const deck = replaceZones(createDeck(), zones, name);
      commit([...decks, deck], deck.id);
    },
    switchTo(id: string): void {
      if (indexOf(id) === -1) return;
      commit(decks, id);
    },
    duplicateCurrent(): void {
      const index = indexOf(currentDeckId);
      if (index === -1) return;
      const copy = duplicateDeck(decks[index]!);
      commit([...decks, copy], copy.id);
    },
    rename(id: string, name: string): void {
      const index = indexOf(id);
      if (index === -1) return;
      const nextDecks = [...decks];
      nextDecks[index] = renameDeck(nextDecks[index], name);
      commit(nextDecks, currentDeckId);
    },
    remove(id: string): void {
      const index = indexOf(id);
      if (index === -1) return;
      const rest = decks.filter((deck) => deck.id !== id);
      if (rest.length === 0) {
        // 删空后自动新建一副空白卡组作为当前
        const blank = createDeck();
        commit([blank], blank.id);
        return;
      }
      // 删除当前卡组后切换到原位置之后的那副（删的是最后一副则回到新的最后一副）
      const nextCurrentId = currentDeckId === id ? rest[Math.min(index, rest.length - 1)].id : currentDeckId;
      commit(rest, nextCurrentId);
    },
    updateCurrent(update: (deck: Deck) => Deck): void {
      const index = indexOf(currentDeckId);
      if (index === -1) return;
      const nextDecks = [...decks];
      nextDecks[index] = update(nextDecks[index]);
      commit(nextDecks, currentDeckId);
    },
  };
}
