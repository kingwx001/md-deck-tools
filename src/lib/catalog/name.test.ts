import assert from "node:assert/strict";
import { test } from "node:test";
import { cardDisplayName } from "./name.ts";
import type { CatalogCard } from "./types.ts";

const card = (overrides: Partial<CatalogCard>): CatalogCard => ({
  id: 89631139,
  name: "Blue-Eyes White Dragon",
  type: "Normal Monster",
  extra: false,
  konamiId: 4007,
  md: { rarity: "UR", nameJa: "青眼の白龍", nameZh: "青眼白龙" },
  ...overrides,
});

test("显示名按 简中 → 日文 → 英文 回退", () => {
  assert.equal(cardDisplayName(card({})), "青眼白龙");
  assert.equal(
    cardDisplayName(card({ md: { rarity: "SR", nameJa: "アトリクス・ミルメレオ", nameZh: null } })),
    "アトリクス・ミルメレオ",
  );
  assert.equal(
    cardDisplayName(card({ md: { rarity: "SR", nameJa: null, nameZh: null } })),
    "Blue-Eyes White Dragon",
  );
  assert.equal(cardDisplayName(card({ md: null })), "Blue-Eyes White Dragon");
  // 空串视为缺失，继续往下回退
  assert.equal(cardDisplayName(card({ md: { rarity: "SR", nameJa: "日文名", nameZh: "" } })), "日文名");
  assert.equal(
    cardDisplayName(card({ md: { rarity: "SR", nameJa: "", nameZh: null } })),
    "Blue-Eyes White Dragon",
  );
});
