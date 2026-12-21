// 卡组编辑操作：全部返回新对象（不可变更新），不改动传入的卡组。
// 张数上限与合法性不在这里管——编辑器允许暂时超出上限，超出部分由 validate.ts 指出。
import { strings } from "../i18n/strings.zh-CN.ts";
import type { YdkZones } from "../codec/ydk.ts";
import type { Deck, DeckZone, GroupedCard } from "./types.ts";

const copies = (id: number, count: number): number[] => Array.from({ length: count }, () => id);

function withZone(deck: Deck, zone: DeckZone, cards: readonly number[]): Deck {
  return {
    ...deck,
    main: zone === "main" ? cards : deck.main,
    extra: zone === "extra" ? cards : deck.extra,
    side: zone === "side" ? cards : deck.side,
    updatedAt: Date.now(),
  };
}

/** 新建一副空白卡组 */
export function createDeck(name: string = strings.deck.defaultName): Deck {
  return { id: crypto.randomUUID(), name, main: [], extra: [], side: [], updatedAt: Date.now() };
}

/** 重命名（卡组列表用） */
export function renameDeck(deck: Deck, name: string): Deck {
  return { ...deck, name, updatedAt: Date.now() };
}

/** 在区域末尾追加一张卡（加入顺序） */
export function addCard(deck: Deck, zone: DeckZone, id: number): Deck {
  return withZone(deck, zone, [...deck[zone], id]);
}

/** 加 1 / 减 1。减到 0 时该卡从区域移除（移除的是最后加入的那张）；没有这张卡时减 1 不变、加 1 追加 */
export function changeCount(deck: Deck, zone: DeckZone, id: number, delta: 1 | -1): Deck {
  const zoneCards = deck[zone];
  if (delta === 1) return withZone(deck, zone, [...zoneCards, id]);
  const last = zoneCards.lastIndexOf(id);
  if (last === -1) return deck;
  return withZone(deck, zone, [...zoneCards.slice(0, last), ...zoneCards.slice(last + 1)]);
}

/** 删除某张卡的全部份数；没有这张卡时原样返回 */
export function removeCard(deck: Deck, zone: DeckZone, id: number): Deck {
  if (!deck[zone].includes(id)) return deck;
  return withZone(deck, zone, deck[zone].filter((current) => current !== id));
}

/** 把某张卡的全部份数替换为另一张卡：卡 B 出现在卡 A 首次出现的位置、张数不变，其余卡及其顺序不变 */
export function replaceAll(deck: Deck, zone: DeckZone, fromId: number, toId: number): Deck {
  if (fromId === toId) return deck;
  const count = deck[zone].filter((current) => current === fromId).length;
  if (count === 0) return deck;
  const next: number[] = [];
  let inserted = false;
  for (const current of deck[zone]) {
    if (current === fromId) {
      if (!inserted) {
        next.push(...copies(toId, count));
        inserted = true;
      }
      continue;
    }
    next.push(current);
  }
  return withZone(deck, zone, next);
}

/** 用导入的三区内容替换当前卡组（保留卡组标识；传入名称时一并改名。
 *  卡片库中不存在的卡号原样保留，不在模型层按卡片库过滤） */
export function replaceZones(deck: Deck, zones: YdkZones, name?: string): Deck {
  return {
    ...deck,
    name: name ?? deck.name,
    main: [...zones.main],
    extra: [...zones.extra],
    side: [...zones.side],
    updatedAt: Date.now(),
  };
}

/** 清空三个区域（清空前的确认由界面负责） */
export function clearDeck(deck: Deck): Deck {
  return { ...deck, main: [], extra: [], side: [], updatedAt: Date.now() };
}

/** 以当前卡组为模板复制：三个区域相同、名称加「副本」后缀、新的标识 */
export function duplicateDeck(deck: Deck): Deck {
  return { ...createDeck(`${deck.name} ${strings.deck.copySuffix}`), main: deck.main, extra: deck.extra, side: deck.side };
}

/** 同名卡合并成一个条目，按区域中首次出现的位置排序 */
export function groupCards(zone: readonly number[]): GroupedCard[] {
  const groups: GroupedCard[] = [];
  const firstAt = new Map<number, number>();
  for (const id of zone) {
    const at = firstAt.get(id);
    if (at === undefined) {
      firstAt.set(id, groups.length);
      groups.push({ id, count: 1 });
    } else {
      groups[at].count += 1;
    }
  }
  return groups;
}
