// 卡片库产物的类型定义。运行时数据来自 public/data/ 下的静态文件（由 scripts/build-cards.ts 生成）。

/** public/data/manifest.json：描述这一版卡片库的内容版本与来源 */
export type CatalogManifest = {
  /** 内容哈希的前 16 位十六进制：同样的输入得到同样的版本号 */
  version: string;
  /** 生成时间，ISO 8601 */
  generatedAt: string;
  /** 卡片库记录总数 */
  cardCount: number;
  /** 其中在 Master Duel 卡池内的记录数 */
  mdCardCount: number;
  banlist: {
    /** 禁限表来源标识，例如 master-duel */
    source: string;
    /** 禁限表生效日期，YYYY-MM-DD */
    date: string;
    /** 被限制（禁止 / 限制 / 准限制）的卡数 */
    entries: number;
  };
};

/** public/data/cards.json 的一条记录 */
export type CatalogCard = {
  /** 卡号（password），主键 */
  id: number;
  /** 英文名（YGOPRODeck） */
  name: string;
  /** YGOPRODeck 的类型串，例如 "Effect Monster"、"Link Monster"、"Spell Card" */
  type: string;
  /** 只能放进额外卡组：融合 / 同调 / 超量 / 连接 */
  extra: boolean;
  /** Konami ID（cid）；数据源没有给出时为 null */
  konamiId: number | null;
  /** Master Duel 卡池信息；不在卡池内为 null */
  md: {
    /** MD 稀有度（N / R / SR / UR） */
    rarity: string | null;
    /** 日文名；数据源基本不提供 */
    nameJa: string | null;
    /** 简体中文名 */
    nameZh: string | null;
  } | null;
};

/** 禁限等级，即允许放进卡组的张数：0 禁用、1 限制、2 准限制 */
export type BanlistLimit = 0 | 1 | 2;

/**
 * public/data/card-stats.json 的一条记录，按固定顺序的元组：种族 / 属性 / 等级 / 攻击 / 防御 / 连接值 / 灵摆刻度。
 * 数据源（YGOPRODeck）对该卡不适用的维度为 null：魔法・陷阱只有种族（其种类，如 Normal / Continuous），
 * 连接怪没有等级与防御，非灵摆没有刻度。元组省体积（全站 1.5 万条约数百 KB，gzip 后更小），顺序以这里为准。
 */
export type CatalogCardStats = readonly [
  race: string | null,
  attribute: string | null,
  level: number | null,
  atk: number | null,
  def: number | null,
  link: number | null,
  scale: number | null,
];

/** public/data/banlist.json：只列出被限制的卡 */
export type CatalogBanlist = {
  /** 禁限表来源标识，例如 master-duel */
  source: string;
  /** 生效日期，YYYY-MM-DD */
  date: string;
  /** 卡号 → 允许张数 */
  limits: Record<string, BanlistLimit>;
};
