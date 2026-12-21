// 卡片显示名的回退顺序，与卡组列表、搜索结果保持一致。
import type { CatalogCard } from "./types.ts";

/** 显示名：简体中文名 → 日文名 → 英文名；前两者缺失或为空串时依次回退 */
export function cardDisplayName(card: CatalogCard): string {
  return card.md?.nameZh || card.md?.nameJa || card.name;
}
