// 把四个数据源合并成站点使用的卡片库。纯函数：不发请求、不读写文件，输入是已解析的 JSON，输出可以直接序列化成 public/data/ 下的产物。
//
//   YGOPRODeck cardinfo.php?misc=yes     主表：卡号、英文名、类型、Konami ID
//   yaml-yugi master-duel-raw.json       MD 卡池：英文名、简中名、稀有度（按规范化后的英文名连接）；
//                                        条目里的简中卡文（sc_text）随连接带出，单独成 card-texts.json 产物
//   yaml-yugi-limit-regulation           MD 禁限表：Konami ID → 禁限等级（按 Konami ID 映射成卡号）
//   MasterDuelMeta cards                 MD 异画补充：alternateArt 条目的（konamiID, _id）→ mdm-art-variants.json
//                                        （YGOPRODeck 不收录一批 MD 专属异画，如黑魔女 Diabellstar 的活动卡面）
//
// 顶层结构不对（拿到的不是预期的文件）时抛错，构建应当失败；单条记录的问题只写进报告，不中断。
import { createHash } from "node:crypto";
import type { BanlistLimit, CatalogBanlist, CatalogCard, CatalogCardStats } from "../../src/lib/catalog/types.ts";
import { MDM_ART_ID_PATTERN } from "../../src/lib/image/artwork.ts";

export const BANLIST_SOURCE = "master-duel";

/** 版本号是内容哈希的前 16 位十六进制 */
export const CATALOG_VERSION_LENGTH = 16;

const GREEK_NAMES: Record<string, string | undefined> = {
  "α": "alpha",
  "β": "beta",
  "γ": "gamma",
  "δ": "delta",
  "ε": "epsilon",
  "ζ": "zeta",
  "η": "eta",
  "θ": "theta",
  "ι": "iota",
  "κ": "kappa",
  "λ": "lambda",
  "μ": "mu",
  "ν": "nu",
  "ξ": "xi",
  "ο": "omicron",
  "π": "pi",
  "ρ": "rho",
  "ς": "sigma",
  "σ": "sigma",
  "τ": "tau",
  "υ": "upsilon",
  "φ": "phi",
  "χ": "chi",
  "ψ": "psi",
  "ω": "omega",
};
const COMBINING_MARKS = /\p{M}+/gu;
const GREEK_LETTERS = /[α-ω]/gu;
// · • ‧ ・
const MIDDLE_DOTS = /[\u00b7\u2022\u2027\u30fb]+/gu;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const EXTRA_DECK_KEYWORDS = ["Fusion", "Synchro", "XYZ", "Link"];
const EXTRA_DECK_FRAMES = new Set(["fusion", "synchro", "xyz", "link"]);

/**
 * 连接用的英文名键。两边对同一张卡的写法常有细小差别，所以除了 NFKC、忽略大小写、合并空白之外，
 * 还去掉变音符号（Mariña / Marina）与中点（Spell Reactor ・RE / Spell Reactor RE），并把希腊字母换成拼写
 * （Falchionβ / Falchion Beta）。其余标点必须保留：全部去掉的话
 * 「Ectoplasmic Fortification」与「Ectoplasmic Fortification!」会撞键。
 */
export function normalizeCardName(name: string): string {
  return name
    .normalize("NFKC")
    .toLowerCase()
    .normalize("NFD")
    .replace(COMBINING_MARKS, "")
    .replace(MIDDLE_DOTS, "")
    .replace(GREEK_LETTERS, (letter) => ` ${GREEK_NAMES[letter] ?? letter} `)
    .replace(/\s+/g, " ")
    .trim();
}

/** YGOPRODeck 的类型串里出现融合 / 同调 / 超量 / 连接任一字的卡只能放进额外卡组（「Synchro Tuner Monster」这类变体也算） */
export function isExtraDeckType(type: string): boolean {
  const words = type.split(/\s+/);
  return EXTRA_DECK_KEYWORDS.some((keyword) => words.includes(keyword));
}

/**
 * 额外卡组标记。类型串和框架（frameType，形如 fusion、xyz_pendulum）两个信号取并集：
 * YGOPRODeck 偶有写法不规范的记录，例如 Blue-Eyes Toon Ultimate Dragon 的类型串是 "Toon Monster"、框架却是 fusion。
 */
export function isExtraDeckCard(type: string, frameType: string): boolean {
  return isExtraDeckType(type) || EXTRA_DECK_FRAMES.has(frameType.split("_")[0] ?? "");
}

/**
 * MD 整包里的英文名与 YGOPRODeck 的 TCG 名对不上的卡（Master Duel 的英文本地化名）。
 * 键为 MD 侧的英文名原文，值为 YGOPRODeck 的英文名；2026-12-21 对照效果文本逐条核实。
 */
export const MD_NAME_ALIASES: Record<string, string> = {
  "Reeshaddoll Wendikuruhu": "Reeshaddoll Wendikurhu",
  "Stellarnova Binding": "Stellarnova Bonds",
  'Layer 19 "Sudden Incursion! Super Quantum Black!!"':
    'Layer 19: "Preventing the Invasion! The Pitch-Black Super Quantum!!"',
  "Thorns of Violet Poison": "Thorn Fangs of Violet Poison",
  "Synch Blast Wave": "Synchro Blast Wave",
  "El Shaddoll Meshachrer": "El Shaddoll Meshahrail",
  "Saiba the Soldier Swordsmith": "Saiba the Fighting Swordsmith",
  "Brise the Lightning Lampreyer of Lukunas": "Breeze the Electrovore of Rkunas",
  "Synch Realm": "Synchronized Realm",
  "Arrow of Regulus": "Regulus' Arrow",
};

export type MergeCardsInput = {
  /** YGOPRODeck cardinfo.php?misc=yes 的解析结果 */
  ygoprodeck: unknown;
  /** yaml-yugi master-duel-raw.json 的解析结果 */
  masterDuelRaw: unknown;
  /** 禁限表 current.vector.json 的解析结果 */
  banlist: unknown;
  /** MasterDuelMeta cards 的解析结果（全量数组）；缺省按无 MDM 数据处理 */
  masterDuelMeta?: unknown;
  /** 人工别名（MD 英文名 → YGOPRODeck 英文名），默认 MD_NAME_ALIASES；测试传小表 */
  aliases?: Record<string, string>;
};

export type MergeReport = {
  /** 各数据源读到的记录数 */
  sourceCounts: { ygoprodeck: number; masterDuel: number; banlist: number; masterDuelMeta: number };
  /** 产物统计 */
  stats: { cardCount: number; mdCardCount: number; extraCardCount: number; banlistEntries: number; variantCardCount: number };
  /** MDM 补充异画的分流统计（alternateArt 条目按「进补充表 / 已被 YGOPRODeck 变体覆盖 / 不在卡池 / 字段非法」计数） */
  mdmArt: { added: number; cards: number; duplicates: number; unknownCards: number; invalid: number };
  /** 缺卡号或英文名、无法进入卡片库的记录 */
  skippedRecords: Array<{ source: "ygoprodeck" | "master-duel"; index: number; reason: string }>;
  /** 缺少可选字段的记录数，按字段统计 */
  missingOptionalFields: Record<string, number>;
  /** 卡号重复的 YGOPRODeck 记录（保留第一条） */
  duplicateCardIds: number[];
  /** 卡片库里规范化后英文名相同的记录，按规范化后的名字排序 */
  duplicateNames: Array<{ name: string; cards: Array<{ id: number; name: string }> }>;
  /** YGOPRODeck 里有多个同名候选、无法确定连到哪张卡的 MD 条目 */
  ambiguousMatches: Array<{ title: string; name: string; candidates: string[] }>;
  /** 在 YGOPRODeck 里找不到的 MD 条目 */
  unmatchedMasterDuel: Array<{ title: string; name: string }>;
  /** 多条 MD 条目连到同一张卡：合并成一条，取主条目的信息 */
  duplicateMasterDuelEntries: Array<{ cardId: number; titles: string[] }>;
  /** 禁限表里找不到对应卡号的条目 */
  unmappedBanlistEntries: Array<{ konamiId: string; limit: number }>;
  /** 禁限表里取值不是 0 / 1 / 2 的条目 */
  invalidBanlistEntries: Array<{ konamiId: string; value: unknown }>;
  /** 本次真正用上的人工别名 */
  appliedAliases: string[];
  /** 已经用不上的别名：MD 整包里没有这个名字、已能直接匹配，或指向的卡在 YGOPRODeck 里不存在 / 不唯一 */
  staleAliases: string[];
};

export type MergeResult = {
  /** 按 id 升序 */
  cards: CatalogCard[];
  banlist: CatalogBanlist;
  /** 卡号 → 简中卡文（MD 主条目的 sc_text；没连到 MD 条目或 sc_text 缺失的卡不出现），按卡号升序落键 */
  texts: Record<string, string>;
  /** 卡号 → 卡面数值（种族 / 属性 / 等级 / 攻守 / 连接 / 刻度），按卡号升序落键 */
  cardStats: Record<string, CatalogCardStats>;
  /** 卡号 → 变体卡图 image id（ygoprodeck card_images 里除主卡号外的图，含异画 / 出框；升序），按卡号升序落键。
   *  build-phash 据此给每张卡加算变体参考哈希；数据自身不进公共产物，写入抓取缓存目录 */
  artVariants: Record<string, number[]>;
  /** 卡号 → MDM 补充异画图 id（MasterDuelMeta alternateArt 条目、YGOPRODeck 变体没覆盖的部分；字典序），
   *  按卡号升序落键。与 artVariants 同为 build-phash 的中间输入，写入抓取缓存目录 */
  mdmArtVariants: Record<string, string[]>;
  report: MergeReport;
};

type YgoprodeckCard = {
  id: number;
  name: string;
  type: string;
  frameType: string;
  konamiId: string | null;
  stats: CatalogCardStats;
  /** card_images 里除主卡号外的 image id（升序去重），MD 异画 / 出框卡的参考图来源 */
  arts: number[];
};
type MasterDuelEntry = {
  title: string;
  name: string;
  rarity: string | null;
  nameJa: string | null;
  nameZh: string | null;
  text: string | null;
};
type BanlistVector = { date: string; regulation: Record<string, unknown> };

export function mergeCards(input: MergeCardsInput): MergeResult {
  const report: MergeReport = {
    sourceCounts: { ygoprodeck: 0, masterDuel: 0, banlist: 0, masterDuelMeta: 0 },
    stats: { cardCount: 0, mdCardCount: 0, extraCardCount: 0, banlistEntries: 0, variantCardCount: 0 },
    mdmArt: { added: 0, cards: 0, duplicates: 0, unknownCards: 0, invalid: 0 },
    skippedRecords: [],
    missingOptionalFields: {},
    duplicateCardIds: [],
    duplicateNames: [],
    ambiguousMatches: [],
    unmatchedMasterDuel: [],
    duplicateMasterDuelEntries: [],
    unmappedBanlistEntries: [],
    invalidBanlistEntries: [],
    appliedAliases: [],
    staleAliases: [],
  };

  const source = parseYgoprodeck(input.ygoprodeck, report);
  const masterDuel = parseMasterDuel(input.masterDuelRaw, report);
  const vector = parseBanlist(input.banlist);
  report.sourceCounts.banlist = Object.keys(vector.regulation).length;
  const aliases = input.aliases ?? MD_NAME_ALIASES;

  // 1. YGOPRODeck 主表
  const cards = new Map<number, CatalogCard>();
  const byName = new Map<string, CatalogCard[]>();
  const passcodeByKonamiId = new Map<string, number>();
  for (const record of source) {
    if (cards.has(record.id)) {
      report.duplicateCardIds.push(record.id);
      continue;
    }
    const card: CatalogCard = {
      id: record.id,
      name: record.name,
      type: record.type,
      extra: isExtraDeckCard(record.type, record.frameType),
      konamiId: record.konamiId === null ? null : Number(record.konamiId),
      md: null,
    };
    cards.set(card.id, card);
    const key = normalizeCardName(card.name);
    byName.set(key, [...(byName.get(key) ?? []), card]);
    if (record.konamiId !== null && !passcodeByKonamiId.has(record.konamiId)) {
      passcodeByKonamiId.set(record.konamiId, card.id);
    }
  }
  for (const [key, group] of byName) {
    if (group.length > 1) {
      report.duplicateNames.push({ name: key, cards: group.map((card) => ({ id: card.id, name: card.name })) });
    }
  }
  report.duplicateNames.sort((a, b) => compareStrings(a.name, b.name));

  // 2. 按英文名连接 MD 整包
  const appliedAliases = new Set<string>();
  const masterDuelByCard = new Map<CatalogCard, MasterDuelEntry[]>();
  const textByCard = new Map<number, string>();
  const masterDuelNames = new Set<string>();
  for (const entry of masterDuel) {
    const key = normalizeCardName(entry.name);
    masterDuelNames.add(key);
    const direct = byName.get(key) ?? [];
    let target: CatalogCard | undefined;
    if (direct.length === 1) {
      target = direct[0];
    } else {
      const alias = findAlias(aliases, key);
      const candidates = alias ? (byName.get(normalizeCardName(alias.target)) ?? []) : [];
      if (alias && candidates.length === 1) {
        target = candidates[0];
        appliedAliases.add(alias.name);
      }
    }
    if (!target) {
      if (direct.length > 1) {
        report.ambiguousMatches.push({
          title: entry.title,
          name: entry.name,
          candidates: direct.map((card) => card.name),
        });
      } else {
        report.unmatchedMasterDuel.push({ title: entry.title, name: entry.name });
      }
      continue;
    }
    masterDuelByCard.set(target, [...(masterDuelByCard.get(target) ?? []), entry]);
  }
  report.appliedAliases = Object.keys(aliases).filter((name) => appliedAliases.has(name));
  report.staleAliases = Object.keys(aliases).filter((name) => {
    const direct = byName.get(normalizeCardName(name)) ?? [];
    const needed = masterDuelNames.has(normalizeCardName(name)) && direct.length !== 1;
    return !needed || !appliedAliases.has(name);
  });

  for (const [card, entries] of masterDuelByCard) {
    const primary = pickPrimaryEntry(entries);
    card.md = { rarity: primary.rarity, nameJa: primary.nameJa, nameZh: primary.nameZh };
    if (primary.text !== null) textByCard.set(card.id, primary.text);
    if (entries.length > 1) {
      report.duplicateMasterDuelEntries.push({ cardId: card.id, titles: entries.map((entry) => entry.title).sort(compareStrings) });
    }
  }
  report.duplicateMasterDuelEntries.sort((a, b) => a.cardId - b.cardId);

  // 3. 禁限表：Konami ID → 卡号
  const limits: Record<string, BanlistLimit> = {};
  const mapped: Array<{ passcode: number; limit: BanlistLimit }> = [];
  for (const [rawKonamiId, value] of Object.entries(vector.regulation)) {
    const konamiId = asKonamiId(rawKonamiId);
    const limit = asLimit(value);
    if (konamiId === null || limit === null) {
      report.invalidBanlistEntries.push({ konamiId: rawKonamiId, value });
      continue;
    }
    const passcode = passcodeByKonamiId.get(konamiId);
    if (passcode === undefined) {
      report.unmappedBanlistEntries.push({ konamiId, limit });
      continue;
    }
    mapped.push({ passcode, limit });
  }
  for (const { passcode, limit } of mapped.sort((a, b) => a.passcode - b.passcode)) {
    limits[String(passcode)] = limit;
  }
  report.stats.banlistEntries = mapped.length;

  const sorted = [...cards.values()].sort((a, b) => a.id - b.id);
  report.stats.cardCount = sorted.length;
  report.stats.mdCardCount = masterDuelByCard.size;
  report.stats.extraCardCount = sorted.filter((card) => card.extra).length;

  // 4. 简中卡文：按卡号升序落键，产物顺序确定
  const texts: Record<string, string> = {};
  for (const card of sorted) {
    const text = textByCard.get(card.id);
    if (text !== undefined) texts[String(card.id)] = text;
  }

  // 5. 卡面数值：与卡片一一对应（含魔法・陷阱），按卡号升序落键
  const cardStats: Record<string, CatalogCardStats> = {};
  for (const record of source) {
    const key = String(record.id);
    if (!cards.has(record.id) || key in cardStats) continue; // 重复卡号只保留第一条，与卡片库一致
    cardStats[key] = record.stats;
  }

  // 6. 变体卡图：仅保留进卡片库的卡的变体（重复卡号只保留第一条，与卡片库一致），按卡号升序落键
  const artVariants: Record<string, number[]> = {};
  for (const record of source) {
    const key = String(record.id);
    if (!cards.has(record.id) || key in artVariants || record.arts.length === 0) continue;
    artVariants[key] = record.arts;
  }
  report.stats.variantCardCount = Object.keys(artVariants).length;

  // 7. MDM 补充异画：alternateArt 条目里、YGOPRODeck 变体没覆盖的卡图 id 进补充表。
  //    MDM konamiID 是那张画的 TCG 密码，通常等于该卡某张 YGOPRODeck image id：等于已有变体 id 的条目
  //    上面 coveredArts 已截走（算重叠），走到映射的密码都按「主图 id == 卡号」解出（如黑魔女 72270339）。
  const cardIdByImageId = new Map<number, number>();
  for (const record of source) {
    if (!cardIdByImageId.has(record.id)) cardIdByImageId.set(record.id, record.id);
    for (const art of record.arts) {
      if (!cardIdByImageId.has(art)) cardIdByImageId.set(art, record.id);
    }
  }
  const mdmArtVariants = parseMdmArt(
    input.masterDuelMeta,
    report,
    new Set(source.flatMap((record) => record.arts)),
    cardIdByImageId,
  );

  return {
    cards: sorted,
    banlist: { source: BANLIST_SOURCE, date: vector.date, limits },
    texts,
    cardStats,
    artVariants,
    mdmArtVariants,
    report,
  };
}

/** 版本号：卡片库、禁限表与卡面数值的内容哈希；生成时间不参与，所以同样的输入总是得到同样的版本号 */
export function computeCatalogVersion(
  cards: readonly CatalogCard[],
  banlist: CatalogBanlist,
  cardStats: Record<string, CatalogCardStats>,
): string {
  const hash = createHash("sha256").update(JSON.stringify({ cards, banlist, cardStats })).digest("hex");
  return hash.slice(0, CATALOG_VERSION_LENGTH);
}

function parseYgoprodeck(value: unknown, report: MergeReport): YgoprodeckCard[] {
  const root = asRecord(value);
  if (!root || !Array.isArray(root.data)) {
    throw new Error("数据源结构不符：YGOPRODeck 的响应里没有 data 数组");
  }
  report.sourceCounts.ygoprodeck = root.data.length;
  const cards: YgoprodeckCard[] = [];
  root.data.forEach((element, index) => {
    const record = asRecord(element);
    const id = record ? asPasscode(record.id) : null;
    const name = record ? asName(record.name) : null;
    if (!record || id === null || name === null) {
      report.skippedRecords.push({
        source: "ygoprodeck",
        index,
        reason: !record ? "记录不是对象" : id === null ? "缺少卡号" : "缺少英文名",
      });
      return;
    }
    const type = asName(record.type);
    if (type === null) countMissing(report, "ygoprodeck.type");
    const konamiId = findKonamiId(record.misc_info);
    if (konamiId === null) countMissing(report, "ygoprodeck.konami_id");
    const race = asName(record.race);
    if (race === null) countMissing(report, "ygoprodeck.race");
    const arts = parseArtVariants(record.card_images, id, report);
    cards.push({
      id,
      name,
      type: type ?? "",
      frameType: asName(record.frameType) ?? "",
      konamiId,
      stats: [
        race,
        asName(record.attribute),
        asNumber(record.level),
        asNumber(record.atk),
        asNumber(record.def),
        asNumber(record.linkval),
        asNumber(record.scale),
      ],
      arts,
    });
  });
  return cards;
}

/** card_images 里除主卡号外的 image id（升序去重），即 MD 异画 / 出框卡的参考图 id。
 *  card_images 缺失或不是数组时记缺失字段并视为无变体；单个变体条目结构非法则静默跳过 */
function parseArtVariants(value: unknown, mainId: number, report: MergeReport): number[] {
  if (!Array.isArray(value)) {
    countMissing(report, "ygoprodeck.card_images");
    return [];
  }
  const set = new Set<number>();
  for (const element of value) {
    const record = asRecord(element);
    const id = record ? asPasscode(record.id) : null;
    if (id !== null && id !== mainId) set.add(id);
  }
  return [...set].sort((a, b) => a - b);
}

function parseMasterDuel(value: unknown, report: MergeReport): MasterDuelEntry[] {
  if (!Array.isArray(value)) {
    throw new Error("数据源结构不符：master-duel-raw.json 不是数组");
  }
  report.sourceCounts.masterDuel = value.length;
  const entries: MasterDuelEntry[] = [];
  value.forEach((element, index) => {
    const record = asRecord(element);
    const name = record ? asName(record.en_name) : null;
    if (!record || name === null) {
      report.skippedRecords.push({
        source: "master-duel",
        index,
        reason: !record ? "记录不是对象" : "缺少 en_name",
      });
      return;
    }
    const rarity = asName(record.rarity);
    const nameJa = asName(record.ja_name);
    const nameZh = asName(record.sc_name);
    const text = asName(record.sc_text);
    if (rarity === null) countMissing(report, "master-duel.rarity");
    if (nameJa === null) countMissing(report, "master-duel.ja_name");
    if (nameZh === null) countMissing(report, "master-duel.sc_name");
    if (text === null) countMissing(report, "master-duel.sc_text");
    entries.push({ title: asName(record.title) ?? name, name, rarity, nameJa, nameZh, text });
  });
  return entries;
}

function parseBanlist(value: unknown): BanlistVector {
  const root = asRecord(value);
  if (!root || typeof root.date !== "string" || !ISO_DATE.test(root.date)) {
    throw new Error("数据源结构不符：禁限表缺少 YYYY-MM-DD 格式的 date");
  }
  const regulation = asRecord(root.regulation);
  if (!regulation) {
    throw new Error("数据源结构不符：禁限表缺少 regulation 对象");
  }
  return { date: root.date, regulation };
}

/**
 * MDM 整包里 alternateArt 为真的条目 = Master Duel 上过异画的卡：konamiID 是该画的 TCG 密码、_id 是 imgserv 图 id
 * （真数据里密码以数字字符串为主）。密码通常等于该卡某张 YGOPRODeck image id（主图 id 或变体 id），
 * 用 image id → 卡号映射解出卡号后进补充表（键 = 卡号）；
 * 密码已被某张 YGOPRODeck 变体 image id 覆盖的条目跳过（参考图已有，不重复算）；
 * 密码解不出卡号（不在卡池）或字段非法的只计数。图 id 要拼进 imgserv 地址，所以带 URL 不安全字符的算非法。
 */
function parseMdmArt(
  value: unknown,
  report: MergeReport,
  coveredArts: ReadonlySet<number>,
  cardIdByImageId: ReadonlyMap<number, number>,
): Record<string, string[]> {
  const stats = { added: 0, cards: 0, duplicates: 0, unknownCards: 0, invalid: 0 };
  if (value === undefined) {
    report.mdmArt = stats;
    return {};
  }
  if (!Array.isArray(value)) {
    throw new Error("数据源结构不符：MasterDuelMeta cards 不是数组");
  }
  report.sourceCounts.masterDuelMeta = value.length;
  const variants: Record<string, Set<string>> = {};
  for (const element of value) {
    const record = asRecord(element);
    if (!record || record.alternateArt !== true) continue;
    const konamiId = asMdmPasscode(record.konamiID);
    const id = asName(record._id);
    if (konamiId === null || id === null || !MDM_ART_ID_PATTERN.test(id)) {
      stats.invalid += 1;
      continue;
    }
    if (coveredArts.has(konamiId)) {
      stats.duplicates += 1;
      continue;
    }
    const cardId = cardIdByImageId.get(konamiId);
    if (cardId === undefined) {
      stats.unknownCards += 1;
      continue;
    }
    const key = String(cardId);
    (variants[key] ??= new Set()).add(id);
  }
  // 按卡号数值升序落键，同卡的图 id 字典序升序，产物顺序确定
  const sorted: Record<string, string[]> = {};
  for (const key of Object.keys(variants).sort((a, b) => Number(a) - Number(b))) {
    sorted[key] = [...variants[key]].sort(compareStrings);
    stats.added += sorted[key].length;
    stats.cards += 1;
  }
  report.mdmArt = stats;
  return sorted;
}

/** 多条 MD 条目连到同一张卡时，标题恰为「<英文名> (Master Duel)」的是主条目；都没有就按标题排序取第一个 */
function pickPrimaryEntry(entries: MasterDuelEntry[]): MasterDuelEntry {
  const sorted = [...entries].sort((a, b) => compareStrings(a.title, b.title));
  return sorted.find((entry) => entry.title === `${entry.name} (Master Duel)`) ?? sorted[0];
}

function findAlias(aliases: Record<string, string>, key: string): { name: string; target: string } | null {
  for (const [name, target] of Object.entries(aliases)) {
    if (normalizeCardName(name) === key) return { name, target };
  }
  return null;
}

function findKonamiId(miscInfo: unknown): string | null {
  if (!Array.isArray(miscInfo)) return null;
  for (const element of miscInfo) {
    const record = asRecord(element);
    if (!record) continue;
    const konamiId = asKonamiId(record.konami_id);
    if (konamiId !== null) return konamiId;
  }
  return null;
}

function countMissing(report: MergeReport, field: string): void {
  report.missingOptionalFields[field] = (report.missingOptionalFields[field] ?? 0) + 1;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** 非空字符串；只有空白的也算缺失 */
function asName(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

function asPasscode(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : null;
}

/** MDM 的 konamiID 是 TCG 密码且真数据以数字字符串为主（少数直接是数字），两种形态都收 */
function asMdmPasscode(value: unknown): number | null {
  if (typeof value === "number") return asPasscode(value);
  if (typeof value === "string" && /^\d+$/.test(value)) return asPasscode(Number(value));
  return null;
}

/** 非负整数（等级 / 攻守 / 连接值 / 刻度）；0 攻的怪兽（如悠悠）也是合法值 */
function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

/** Konami ID 在 YGOPRODeck 里是数字、在禁限表里是字符串，统一成不带前导零的十进制字符串 */
function asKonamiId(value: unknown): string | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? String(number) : null;
}

function asLimit(value: unknown): BanlistLimit | null {
  return value === 0 || value === 1 || value === 2 ? value : null;
}

/** 与运行环境的 locale 无关的字符串比较，保证产物顺序确定 */
function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
