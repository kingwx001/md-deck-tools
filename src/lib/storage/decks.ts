// 卡组本地存储：卡组列表与当前卡组标识写入 localStorage（key 带版本号，载荷里也有 version）。
// 读取时数据缺失 → 空列表；无法解析或版本不受支持 → 空列表并置 reset（界面提示「本地数据已重置」）；
// localStorage 抛异常或不存在 → 降级为实例内存，编辑仍然可用，只是不持久化（界面提示存储不可用）。
// 浏览器接线（传入 window.localStorage）在 6.3 的 store hook 里完成。
import { createDeck } from "../deck/model.ts";
import type { Deck } from "../deck/types.ts";

export const DECKS_KEY = "mdt:decks:v1";
export const CURRENT_DECK_KEY = "mdt:current-deck:v1";
const VERSION = 1;

export type StorageLike = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

export type StoredDecks = {
  decks: Deck[];
  currentDeckId: string | null;
  /** 原有数据损坏被丢弃（界面据此提示「本地数据已重置」）；数据缺失不算损坏 */
  reset: boolean;
};

export type DeckStorage = {
  /** localStorage 不可用（读写曾抛异常或未提供），本次会话只存在内存里 */
  readonly memoryOnly: boolean;
  load(): StoredDecks;
  save(decks: readonly Deck[], currentDeckId: string): void;
};

export function createDeckStorage(storage: StorageLike | null | undefined): DeckStorage {
  const store = storage ?? null;
  const mem: { decks: Deck[]; currentDeckId: string | null } = { decks: [], currentDeckId: null };
  // localStorage 直接不存在（被禁用）在创建时就能确定；抛异常只能在用到时发现
  let memoryOnly = store === null;
  const fallback = (): StoredDecks => {
    memoryOnly = true;
    return { decks: [...mem.decks], currentDeckId: mem.currentDeckId, reset: false };
  };
  return {
    get memoryOnly() {
      return memoryOnly;
    },
    load(): StoredDecks {
      if (!store) return fallback();
      let rawDecks: string | null;
      try {
        rawDecks = store.getItem(DECKS_KEY);
      } catch {
        return fallback();
      }
      const decks: Deck[] = [];
      let reset = false;
      if (rawDecks !== null) {
        const parsed = parseDecks(rawDecks);
        if (parsed === null) reset = true;
        else decks.push(...parsed);
      }
      let currentDeckId: string | null = null;
      try {
        currentDeckId = store.getItem(CURRENT_DECK_KEY) || null;
      } catch {
        // 标识读不出来就当没有，由上层回退到第一副卡组
      }
      return { decks, currentDeckId, reset };
    },
    save(decks: readonly Deck[], currentDeckId: string): void {
      mem.decks = [...decks];
      mem.currentDeckId = currentDeckId;
      if (!store) {
        memoryOnly = true;
        return;
      }
      const payload = JSON.stringify({ version: VERSION, decks });
      try {
        store.setItem(DECKS_KEY, payload);
        store.setItem(CURRENT_DECK_KEY, currentDeckId);
      } catch {
        memoryOnly = true;
      }
    },
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const isIdArray = (value: unknown): value is number[] =>
  Array.isArray(value) && value.every((id) => typeof id === "number" && Number.isInteger(id));

/** 解析卡组列表载荷；结构不对或版本不受支持返回 null（整体丢弃，而不是带着坏数据启动） */
function parseDecks(raw: string): Deck[] | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(value) || value.version !== VERSION || !Array.isArray(value.decks)) return null;
  const decks: Deck[] = [];
  for (const entry of value.decks) {
    const deck = parseDeck(entry);
    if (deck === null) return null;
    decks.push(deck);
  }
  return decks;
}

function parseDeck(entry: unknown): Deck | null {
  if (!isRecord(entry)) return null;
  const { id, name, main, extra, side, updatedAt } = entry;
  if (typeof id !== "string" || id === "") return null;
  if (typeof name !== "string") return null;
  if (!isIdArray(main) || !isIdArray(extra) || !isIdArray(side)) return null;
  if (typeof updatedAt !== "number" || !Number.isFinite(updatedAt)) return null;
  return { id, name, main, extra, side, updatedAt };
}

/** 空白卡组模板：卡组列表为空或被重置时，上层用它建第一副卡组 */
export function blankDeck(): Deck {
  return createDeck();
}
