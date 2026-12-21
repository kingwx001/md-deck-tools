// 卡组数据模型：卡号数组 + 三个区域。数组里一个元素就是一张卡，张数即长度，顺序即加入顺序；
// 与 YDK（逐行卡号）、YDKE（逐个 uint32）天然对应，编解码不需要做数量换算。

export type DeckZone = "main" | "extra" | "side";

export const DECK_ZONES: readonly DeckZone[] = ["main", "extra", "side"];

export type Deck = {
  /** 本地唯一标识（crypto.randomUUID 生成） */
  id: string;
  name: string;
  /** 主卡组：40–45 张（模型不拦上限，编辑器允许暂时超限，由校验指出） */
  main: readonly number[];
  /** 额外卡组：不超过 15 张 */
  extra: readonly number[];
  /** 侧卡组：不超过 15 张 */
  side: readonly number[];
  /** 最后更新时间（epoch 毫秒），每次编辑操作都会更新 */
  updatedAt: number;
};

/** 卡组展示用：同名卡合并成一个条目，按区域中首次出现的位置排序 */
export type GroupedCard = { id: number; count: number };
