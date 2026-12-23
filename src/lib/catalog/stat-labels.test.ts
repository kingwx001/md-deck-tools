// stat-labels 的纯函数测试：英文维度 → 简中标签的映射、类别徽标分词、特性/攻守行的拼装。
import assert from "node:assert/strict";
import { test } from "node:test";
import type { CatalogCardStats } from "./types.ts";
import { attributeLabel, categoryChips, describeCardStats, raceLabel } from "./stat-labels.ts";

const BLUE_EYES: CatalogCardStats = ["Dragon", "LIGHT", 8, 3000, 2500, null, null];

test("raceLabel / attributeLabel：已知值映射简中，未知值原样回退英文", () => {
  assert.equal(raceLabel("Dragon"), "龙");
  assert.equal(raceLabel("Winged Beast"), "鸟兽");
  assert.equal(raceLabel("New Race"), "New Race");
  assert.equal(attributeLabel("DARK"), "暗");
  assert.equal(attributeLabel("DIVINE"), "神");
  assert.equal(attributeLabel("VOID"), "VOID");
});

test("categoryChips：怪兽卡把「怪兽」提到最前，魔法・陷阱按类型串原顺序", () => {
  assert.deepEqual(categoryChips("Effect Monster"), ["怪兽", "效果"]);
  assert.deepEqual(categoryChips("Normal Monster"), ["怪兽", "通常"]);
  assert.deepEqual(categoryChips("Tuner Effect Monster"), ["怪兽", "调整", "效果"]);
  assert.deepEqual(categoryChips("Continuous Trap Card"), ["陷阱", "永续"]);
  assert.deepEqual(categoryChips("Quick-Play Spell Card"), ["魔法", "速攻"]);
  assert.deepEqual(categoryChips("Link Monster"), ["怪兽", "连接"]);
  assert.deepEqual(categoryChips("XYZ Pendulum Monster"), ["怪兽", "超量", "灵摆"]);
  // 数据源新增的词原样保留，"Card" 丢弃
  assert.deepEqual(categoryChips("Newkind Monster Card"), ["怪兽", "Newkind"]);
});

test("describeCardStats：通常怪拼 种族/属性 ★等级 + 攻守", () => {
  assert.deepEqual(describeCardStats("Normal Monster", BLUE_EYES), { traits: "龙/光 ★8", atkDef: "3000/2500" });
  // 维度缺失的怪兽：只拼有的部分，守备缺失显示 -
  assert.deepEqual(describeCardStats("Effect Monster", [null, "DARK", null, 0, null, null, null]), {
    traits: "暗",
    atkDef: "0/-",
  });
});

test("describeCardStats：连接怪用 LINK-N，没有防御", () => {
  assert.deepEqual(describeCardStats("Link Monster", ["Cyberse", "DARK", null, 2800, null, 4, null]), {
    traits: "电子界/暗 LINK-4",
    atkDef: "2800/-",
  });
});

test("describeCardStats：超量怪的阶级在 level 位；灵摆怪加刻度", () => {
  assert.deepEqual(describeCardStats("XYZ Monster", ["Machine", "WIND", 4, 2000, 1500, null, null]), {
    traits: "机械/风 ★4",
    atkDef: "2000/1500",
  });
  assert.deepEqual(describeCardStats("Pendulum Effect Monster", ["Spellcaster", "DARK", 4, 1800, 1000, null, 8]), {
    traits: "魔法师/暗 ★4 刻度 8",
    atkDef: "1800/1000",
  });
});

test("describeCardStats：魔法・陷阱只有类别徽标，不拼特性/攻守", () => {
  assert.deepEqual(describeCardStats("Spell Card", ["Normal", null, null, null, null, null, null]), { traits: "", atkDef: null });
  assert.deepEqual(describeCardStats("Counter Trap Card", ["Counter", null, null, null, null, null, null]), { traits: "", atkDef: null });
});
