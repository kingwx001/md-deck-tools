// 卡面数值的简中标签：YGOPRODeck 的英文维度（种族 / 属性 / 类型词）映射成 Master Duel 简中惯用说法，
// 并拼成详情面板的两行——特性行（种族/属性 星级·连接·刻度）与攻守行。纯函数，未知取值原样回退英文。
import type { CatalogCardStats } from "./types.ts";

/** 种族（怪兽）与魔法・陷阱种类共用的英文名 → 简中表；数据源偶尔新增种族时未知值原样显示 */
const RACE_LABELS: Record<string, string> = {
  Aqua: "水族",
  Beast: "兽",
  "Beast-Warrior": "兽战士",
  "Creator-God": "创造神",
  Cyberse: "电子界",
  Dinosaur: "恐龙",
  "Divine-Beast": "幻神兽",
  Dragon: "龙",
  Fairy: "天使",
  Fiend: "恶魔",
  Fish: "鱼",
  Illusion: "幻想魔",
  Insect: "昆虫",
  Machine: "机械",
  Plant: "植物",
  Psychic: "念动力",
  Pyro: "炎",
  Reptile: "爬虫类",
  Rock: "岩石",
  "Sea Serpent": "海龙",
  Spellcaster: "魔法师",
  Thunder: "雷",
  Warrior: "战士",
  "Winged Beast": "鸟兽",
  Wyrm: "幻龙",
  Zombie: "不死",
};

const ATTRIBUTE_LABELS: Record<string, string> = {
  DARK: "暗",
  LIGHT: "光",
  EARTH: "地",
  WATER: "水",
  FIRE: "炎",
  WIND: "风",
  DIVINE: "神",
};

/** 类型串逐词映射；表里没有的词（数据源新增的类别）原样保留英文，"Card" 直接丢弃 */
const TYPE_WORD_LABELS: Record<string, string | null> = {
  Monster: "怪兽",
  Effect: "效果",
  Flip: "翻转",
  Tuner: "调整",
  Normal: "通常",
  Ritual: "仪式",
  Fusion: "融合",
  Synchro: "同调",
  XYZ: "超量",
  Link: "连接",
  Pendulum: "灵摆",
  Special: "特殊",
  Summon: "召唤",
  Gemini: "二重",
  Spirit: "灵魂",
  Union: "同盟",
  Toon: "卡通",
  Spell: "魔法",
  Trap: "陷阱",
  Continuous: "永续",
  "Quick-Play": "速攻",
  Counter: "反击",
  Equip: "装备",
  Field: "场地",
  Card: null,
};

export function raceLabel(race: string): string {
  return RACE_LABELS[race] ?? race;
}

export function attributeLabel(attribute: string): string {
  return ATTRIBUTE_LABELS[attribute] ?? attribute;
}

/**
 * 类别徽标：Effect Monster → [怪兽, 效果]，Continuous Trap Card → [陷阱, 永续]。
 * 种类词（怪兽 / 魔法 / 陷阱）提到最前（MD 惯用「效果怪兽」「永续陷阱」的语序），其余按类型串原顺序。
 */
export function categoryChips(type: string): string[] {
  const words = type
    .split(/\s+/)
    // 显式查表：表内值是 null（丢弃标记）时 ?? 会错误回退原词
    .map((word) => (word in TYPE_WORD_LABELS ? TYPE_WORD_LABELS[word] : word))
    .filter((word): word is string => word !== null && word !== "");
  const head = words.find((word) => word === "怪兽" || word === "魔法" || word === "陷阱");
  if (head !== undefined && words[0] !== head) {
    words.splice(words.indexOf(head), 1);
    words.unshift(head);
  }
  return words;
}

export type CardStatsDescription = {
  /** 特性行：龙/炎 ★8、电子界/暗 LINK-4、魔术师/暗 ★4 刻度 8；魔法・陷阱为空串 */
  traits: string;
  /** 攻守行：3000/2500；连接怪没有防御显示 2800/-；魔法・陷阱为 null（不显示） */
  atkDef: string | null;
};

/** 把卡面数值元组拼成面板文案；type 用于判断是不是怪兽（魔法・陷阱只有类别徽标够用） */
export function describeCardStats(type: string, stats: CatalogCardStats): CardStatsDescription {
  const [race, attribute, level, atk, def, link, scale] = stats;
  if (!type.includes("Monster")) return { traits: "", atkDef: null };

  const parts: string[] = [];
  if (race !== null) parts.push(raceLabel(race));
  if (attribute !== null) parts.push(attributeLabel(attribute));
  const traits = parts.join("/");

  const markers: string[] = [];
  if (link !== null) markers.push(`LINK-${link}`);
  else if (level !== null) markers.push(`★${level}`);
  if (scale !== null) markers.push(`刻度 ${scale}`);

  return {
    traits: [traits, ...markers].filter((part) => part !== "").join(" "),
    atkDef: atk !== null ? `${atk}/${def ?? "-"}` : null,
  };
}
