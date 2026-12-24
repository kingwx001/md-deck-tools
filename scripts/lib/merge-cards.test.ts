// merge-cards 的小样本测试：覆盖未匹配、重名、缺字段、禁限表条目无对应卡号，以及版本号的稳定性。
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  BANLIST_SOURCE,
  CATALOG_VERSION_LENGTH,
  computeCatalogVersion,
  isExtraDeckCard,
  isExtraDeckType,
  mergeCards,
  normalizeCardName,
  type MergeCardsInput,
} from "./merge-cards.ts";

const BLUE_EYES = 89631139;

/** 一条 YGOPRODeck 记录；不给 konami_id 时取卡号的个位，测试里够用。card_images 默认只有主图 */
function ygoprodeckCard(id: number, name: string, extra: Record<string, unknown> = {}) {
  return { id, name, type: "Effect Monster", misc_info: [{ konami_id: id % 10 }], card_images: [{ id }], ...extra };
}

/** 一条 MD 整包记录 */
function masterDuelCard(name: string, extra: Record<string, unknown> = {}) {
  return { title: `${name} (Master Duel)`, en_name: name, sc_name: `简中·${name}`, rarity: "R", ...extra };
}

type Fixture = {
  ygoprodeck: { data: Record<string, unknown>[] };
  masterDuelRaw: unknown[];
  banlist: { date: string; regulation: Record<string, unknown> };
  masterDuelMeta?: unknown;
};

function fixture(): Fixture {
  return {
    ygoprodeck: {
      data: [
        ygoprodeckCard(BLUE_EYES, "Blue-Eyes White Dragon", {
          type: "Normal Monster",
          misc_info: [{ konami_id: 4007 }],
          race: "Dragon",
          attribute: "LIGHT",
          level: 8,
          atk: 3000,
          def: 2500,
        }),
        ygoprodeckCard(20000002, "Falchion Beta", { type: "Spell Card", race: "Normal" }),
        ygoprodeckCard(20000003, "Marina, Princess of Sunflowers"),
        ygoprodeckCard(20000004, "Spell Reactor RE"),
        ygoprodeckCard(20000005, "Borrelsword Dragon", { type: "Link Monster", race: "Dragon", attribute: "DARK", atk: 3000, linkval: 4 }),
        ygoprodeckCard(20000006, "Solemn Strike", { type: "Trap Card", race: "Counter", misc_info: [] }),
      ],
    },
    masterDuelRaw: [
      masterDuelCard("Blue-Eyes White Dragon", { sc_name: "青眼白龙", rarity: "UR", sc_text: "以高攻击力著称的传说之龙。" }),
      masterDuelCard("Falchionβ", { sc_name: undefined }),
      masterDuelCard("Mariña, Princess of Sunflowers", { sc_text: "这张卡召唤成功时才能发动。" }),
      masterDuelCard("Spell Reactor ・RE"),
      masterDuelCard("Ghost Card"),
    ],
    banlist: { date: "2026-12-04", regulation: { 4007: 0, 3: 1, 9999: 2, 5: 3 } },
  };
}

function indexById<T extends { id: number }>(cards: ReadonlyArray<T>): Map<number, T> {
  return new Map(cards.map((card) => [card.id, card] as const));
}

test("按规范化英文名连接 MD 整包：稀有度、简中名、卡文进入合并结果，不在 MD 的卡 md 为 null", () => {
  const { cards, report, texts } = mergeCards(fixture());
  const byId = indexById(cards);

  assert.deepEqual(byId.get(BLUE_EYES), {
    id: BLUE_EYES,
    name: "Blue-Eyes White Dragon",
    type: "Normal Monster",
    extra: false,
    konamiId: 4007,
    md: { rarity: "UR", nameJa: null, nameZh: "青眼白龙" },
  });
  // 希腊字母、变音符号、中点在连接前被抹平
  assert.deepEqual(byId.get(20000002)?.md, { rarity: "R", nameJa: null, nameZh: null });
  assert.equal(byId.get(20000003)?.md?.nameZh, "简中·Mariña, Princess of Sunflowers");
  assert.ok(byId.get(20000004)?.md);
  // 不在 MD 卡池的卡仍然保留
  assert.equal(byId.get(20000005)?.md, null);
  assert.equal(byId.get(20000005)?.extra, true);
  assert.equal(byId.get(20000006)?.konamiId, null);

  // 未匹配的 MD 条目写进报告，卡片库里不会多出一条记录
  assert.deepEqual(report.unmatchedMasterDuel, [{ title: "Ghost Card (Master Duel)", name: "Ghost Card" }]);
  assert.equal(cards.length, 6);
  // 卡号唯一，按 id 升序
  assert.deepEqual(cards.map((card) => card.id), [20000002, 20000003, 20000004, 20000005, 20000006, BLUE_EYES]);
  assert.deepEqual(report.stats, { cardCount: 6, mdCardCount: 4, extraCardCount: 1, banlistEntries: 2, variantCardCount: 0 });
  assert.deepEqual(report.sourceCounts, { ygoprodeck: 6, masterDuel: 5, banlist: 4, masterDuelMeta: 0 });

  // MD 主条目的简中卡文按卡号升序落键；没连到 MD（20000005）或缺 sc_text（20000002）的卡不出现
  assert.deepEqual(texts, {
    "20000003": "这张卡召唤成功时才能发动。",
    [String(BLUE_EYES)]: "以高攻击力著称的传说之龙。",
  });
});

test("卡面数值：每个卡号一条 7 元组（种族 / 属性 / 等级 / 攻守 / 连接 / 刻度），缺的维度落 null", () => {
  const { cardStats } = mergeCards(fixture());

  // 通常怪：七维里等级攻守全有，连接 / 刻度为 null
  assert.deepEqual(cardStats[String(BLUE_EYES)], ["Dragon", "LIGHT", 8, 3000, 2500, null, null]);
  // 魔法：只有种类进种族位，其余全 null
  assert.deepEqual(cardStats["20000002"], ["Normal", null, null, null, null, null, null]);
  // 陷阱同理
  assert.deepEqual(cardStats["20000006"], ["Counter", null, null, null, null, null, null]);
  // 连接怪：等级 / 防御为 null，linkval 落连接位
  assert.deepEqual(cardStats["20000005"], ["Dragon", "DARK", null, 3000, null, 4, null]);
  // 没有任何维度数据的卡落全 null 元组，条目一个不少
  assert.deepEqual(cardStats["20000003"], [null, null, null, null, null, null, null]);
  assert.deepEqual(cardStats["20000004"], [null, null, null, null, null, null, null]);
  assert.equal(Object.keys(cardStats).length, 6);
});

test("变体卡图：card_images 里除主卡号外的 image id 升序去重进 artVariants；缺失或非数组记缺失字段；重复卡号保留第一条", () => {
  const { artVariants, report } = mergeCards({
    ygoprodeck: {
      data: [
        // 异画卡：主图 + 两张异画（乱序 + 重复），arts 应升序去重且不含主卡号
        ygoprodeckCard(14558127, "Ash Blossom & Joyous Spring", {
          card_images: [{ id: 14558128 }, { id: 14558127 }, { id: 14558128 }, { id: 14558129 }],
        }),
        // 只有主图：不进 artVariants
        ygoprodeckCard(2, "Plain"),
        // 无 card_images：记缺失字段，不进 artVariants
        ygoprodeckCard(3, "No Images", { card_images: undefined }),
        // card_images 不是数组：记缺失字段
        ygoprodeckCard(4, "Bad Images", { card_images: "nope" }),
        // 非法条目（非对象 / 卡号非法）静默跳过，合法变体仍保留
        ygoprodeckCard(5, "Partially Bad", { card_images: [{ id: 51 }, "junk", { id: "x" }, { image_url: "y" }] }),
        // 卡号重复：artVariants 与卡片库一致保留第一条的变体
        ygoprodeckCard(6, "Dup First", { card_images: [{ id: 61 }] }),
        ygoprodeckCard(6, "Dup Second", { card_images: [{ id: 62 }] }),
      ],
    },
    masterDuelRaw: [],
    banlist: { date: "2026-12-04", regulation: {} },
  });

  assert.deepEqual(artVariants, {
    "14558127": [14558128, 14558129],
    "5": [51],
    "6": [61],
  });
  // 键按卡号升序落序（数值序，不是字典序）
  assert.deepEqual(Object.keys(artVariants), ["5", "6", "14558127"]);
  assert.equal(report.stats.variantCardCount, 3);
  assert.equal(report.missingOptionalFields["ygoprodeck.card_images"], 2);
});

test("卡面数值：卡号重复的第二条记录不进字典；未通过校验的记录（卡号缺失被跳过）也不进", () => {
  const { cardStats } = mergeCards({
    ygoprodeck: {
      data: [
        ygoprodeckCard(1, "First", { race: "Warrior" }),
        ygoprodeckCard(1, "Second", { race: "Dragon" }),
        { name: "No Id", race: "Fiend" },
      ],
    },
    masterDuelRaw: [],
    banlist: { date: "2026-12-04", regulation: {} },
  });

  assert.deepEqual(cardStats, { "1": ["Warrior", null, null, null, null, null, null] });
});

test("normalizeCardName：NFKC、忽略大小写、合并空白，并抹平变音符号、中点、希腊字母", () => {
  assert.equal(normalizeCardName("Blue-Eyes White Dragon"), "blue-eyes white dragon");
  assert.equal(normalizeCardName("  BLUE-EYES   white  dragon "), "blue-eyes white dragon");
  assert.equal(normalizeCardName("Ｂｌｕｅ-Ｅｙｅｓ"), "blue-eyes");
  assert.equal(normalizeCardName("Mariña, Princess of Sunflowers"), "marina, princess of sunflowers");
  assert.equal(normalizeCardName("Machine Lord Ür"), "machine lord ur");
  assert.equal(normalizeCardName("Spell Reactor ・RE"), "spell reactor re");
  assert.equal(normalizeCardName("Falchionβ"), "falchion beta");
  assert.equal(normalizeCardName("Damage Vaccine Ω MAX"), "damage vaccine omega max");
  // 标点要保留，否则这两张卡会撞键
  assert.notEqual(normalizeCardName("Ectoplasmic Fortification"), normalizeCardName("Ectoplasmic Fortification!"));
});

test("额外卡组标记：类型串含融合 / 同调 / 超量 / 连接", () => {
  for (const type of [
    "Fusion Monster",
    "Synchro Monster",
    "XYZ Monster",
    "Link Monster",
    "Synchro Tuner Monster",
    "Pendulum Effect Fusion Monster",
    "XYZ Pendulum Monster",
  ]) {
    assert.equal(isExtraDeckType(type), true, type);
  }
  for (const type of [
    "Effect Monster",
    "Tuner Monster",
    "Pendulum Tuner Monster",
    "Pendulum Effect Ritual Monster",
    "Normal Monster",
    "Spell Card",
    "Trap Card",
    "Token",
    "Skill Card",
    "",
  ]) {
    assert.equal(isExtraDeckType(type), false, type);
  }
});

test("额外卡组标记：类型串没写关键字的融合怪兽按 frameType 判定", () => {
  // YGOPRODeck 对 Blue-Eyes Toon Ultimate Dragon 的类型串只写了 "Toon Monster"
  assert.equal(isExtraDeckCard("Toon Monster", "fusion"), true);
  assert.equal(isExtraDeckCard("Effect Monster", "synchro_pendulum"), true);
  assert.equal(isExtraDeckCard("Effect Monster", "xyz_pendulum"), true);
  assert.equal(isExtraDeckCard("Pendulum Effect Monster", "effect_pendulum"), false);
  assert.equal(isExtraDeckCard("Pendulum Normal Monster", "normal_pendulum"), false);
  assert.equal(isExtraDeckCard("Normal Monster", ""), false);

  const { cards, report } = mergeCards({
    ygoprodeck: {
      data: [
        ygoprodeckCard(71808988, "Blue-Eyes Toon Ultimate Dragon", { type: "Toon Monster", frameType: "fusion" }),
        ygoprodeckCard(16172067, "Performapal Odd-Eyes Unicorn", { type: "Pendulum Effect Monster", frameType: "effect_pendulum" }),
      ],
    },
    masterDuelRaw: [],
    banlist: { date: "2026-12-04", regulation: {} },
  });
  assert.deepEqual(cards.map((card) => [card.id, card.extra]), [[16172067, false], [71808988, true]]);
  assert.equal(report.stats.extraCardCount, 1);
});

test("重名：YGOPRODeck 侧同名导致歧义；多条 MD 条目连到同一张卡时合并并报告", () => {
  const { cards, report } = mergeCards({
    ygoprodeck: {
      data: [
        ygoprodeckCard(1, "Black Luster Soldier", { type: "Ritual Monster" }),
        ygoprodeckCard(2, "Marina, Princess of Sunflowers"),
        ygoprodeckCard(3, "Mariña, Princess of Sunflowers"),
      ],
    },
    masterDuelRaw: [
      masterDuelCard("Black Luster Soldier", {
        title: "Black Luster Soldier (Master Duel Normal)",
        sc_name: "混沌士兵·通常",
        rarity: "UR",
      }),
      masterDuelCard("Black Luster Soldier", { title: "Black Luster Soldier (Master Duel)", sc_name: "混沌士兵", rarity: "N" }),
      masterDuelCard("Mariña, Princess of Sunflowers"),
    ],
    banlist: { date: "2026-12-04", regulation: {} },
  });

  // 同一张卡的两条 MD 条目：取标题不带额外后缀的主条目
  assert.deepEqual(cards[0]?.md, { rarity: "N", nameJa: null, nameZh: "混沌士兵" });
  assert.deepEqual(report.duplicateMasterDuelEntries, [
    {
      cardId: 1,
      titles: ["Black Luster Soldier (Master Duel Normal)", "Black Luster Soldier (Master Duel)"],
    },
  ]);
  // 报告里列出规范化后同名的卡
  assert.deepEqual(report.duplicateNames, [
    {
      name: "marina, princess of sunflowers",
      cards: [
        { id: 2, name: "Marina, Princess of Sunflowers" },
        { id: 3, name: "Mariña, Princess of Sunflowers" },
      ],
    },
  ]);
  // 同名的候选不止一张时无法确定连到哪张，记为歧义而不是随便挑一张
  assert.deepEqual(report.ambiguousMatches, [
    {
      title: "Mariña, Princess of Sunflowers (Master Duel)",
      name: "Mariña, Princess of Sunflowers",
      candidates: ["Marina, Princess of Sunflowers", "Mariña, Princess of Sunflowers"],
    },
  ]);
  assert.equal(cards[1]?.md, null);
  assert.equal(cards[2]?.md, null);
  assert.equal(report.stats.mdCardCount, 1);
});

test("YGOPRODeck 卡号重复时保留第一条并报告", () => {
  const input = fixture();
  input.ygoprodeck = { data: [ygoprodeckCard(1, "First"), ygoprodeckCard(1, "Second")] };
  input.masterDuelRaw = [];

  const { cards, report } = mergeCards(input);

  assert.deepEqual(cards.map((card) => card.name), ["First"]);
  assert.deepEqual(report.duplicateCardIds, [1]);
  assert.equal(report.sourceCounts.ygoprodeck, 2);
});

test("缺字段：可选字段缺失时留空并计数；缺卡号或英文名的记录跳过并报告", () => {
  const { cards, report } = mergeCards({
    ...fixture(),
    ygoprodeck: {
      data: [
        ygoprodeckCard(1, "Bare", { type: undefined }),
        { id: 2 },
        { name: "No Id" },
        "not an object",
        ygoprodeckCard(3, "Odd Konami Id", { misc_info: [{ konami_id: "abc" }, { konami_id: " 42 " }] }),
        ygoprodeckCard(4, "No Konami Id", { misc_info: [] }),
      ],
    },
    masterDuelRaw: [{ title: "Bare (Master Duel)", en_name: "Bare" }, { title: "Nameless", sc_name: "x" }, 42],
  });

  assert.deepEqual(report.skippedRecords, [
    { source: "ygoprodeck", index: 1, reason: "缺少英文名" },
    { source: "ygoprodeck", index: 2, reason: "缺少卡号" },
    { source: "ygoprodeck", index: 3, reason: "记录不是对象" },
    { source: "master-duel", index: 1, reason: "缺少 en_name" },
    { source: "master-duel", index: 2, reason: "记录不是对象" },
  ]);
  assert.deepEqual(
    cards.map((card) => [card.id, card.name, card.type, card.extra, card.konamiId]),
    [
      [1, "Bare", "", false, 1],
      [3, "Odd Konami Id", "Effect Monster", false, 42],
      [4, "No Konami Id", "Effect Monster", false, null],
    ],
  );
  assert.deepEqual(cards[0]?.md, { rarity: null, nameJa: null, nameZh: null });
  assert.deepEqual(report.missingOptionalFields, {
    "ygoprodeck.type": 1,
    "ygoprodeck.konami_id": 1,
    "ygoprodeck.race": 3,
    "master-duel.rarity": 1,
    "master-duel.ja_name": 1,
    "master-duel.sc_name": 1,
    "master-duel.sc_text": 1,
  });
  assert.deepEqual(report.sourceCounts, { ygoprodeck: 6, masterDuel: 3, banlist: 4, masterDuelMeta: 0 });
});

test("禁限表：按 Konami ID 映射到卡号，带来源与日期；无对应卡号或取值非法的条目写进报告", () => {
  const { banlist, report } = mergeCards(fixture());

  assert.deepEqual(banlist, {
    source: BANLIST_SOURCE,
    date: "2026-12-04",
    limits: { "20000003": 1, [String(BLUE_EYES)]: 0 },
  });
  assert.deepEqual(report.unmappedBanlistEntries, [{ konamiId: "9999", limit: 2 }]);
  assert.deepEqual(report.invalidBanlistEntries, [{ konamiId: "5", value: 3 }]);
  assert.equal(report.stats.banlistEntries, 2);
});

test("人工别名：MD 的英文本地化名连到 YGOPRODeck 的卡；用不上的别名写进报告", () => {
  const input: MergeCardsInput = {
    ygoprodeck: {
      data: [ygoprodeckCard(BLUE_EYES, "Blue-Eyes White Dragon"), ygoprodeckCard(7, "Synchronized Realm")],
    },
    masterDuelRaw: [
      masterDuelCard("Synch Realm"),
      masterDuelCard("Blue-Eyes White Dragon"),
      masterDuelCard("Target Gone"),
    ],
    banlist: { date: "2026-12-04", regulation: {} },
    aliases: {
      "Synch Realm": "Synchronized Realm",
      "Blue-Eyes White Dragon": "Synchronized Realm",
      "Old Alias Name": "Blue-Eyes White Dragon",
      "Target Gone": "No Such Card",
    },
  };

  const { cards, report } = mergeCards(input);

  assert.equal(indexById(cards).get(7)?.md?.nameZh, "简中·Synch Realm");
  assert.deepEqual(report.appliedAliases, ["Synch Realm"]);
  assert.deepEqual([...report.staleAliases].sort(), ["Blue-Eyes White Dragon", "Old Alias Name", "Target Gone"]);
  // 指向的卡不存在时条目仍然是未匹配
  assert.deepEqual(report.unmatchedMasterDuel, [{ title: "Target Gone (Master Duel)", name: "Target Gone" }]);
});

test("不传 aliases 时使用内置别名表", () => {
  const { cards, report } = mergeCards({
    ygoprodeck: { data: [ygoprodeckCard(7, "Synchronized Realm")] },
    masterDuelRaw: [masterDuelCard("Synch Realm")],
    banlist: { date: "2026-12-04", regulation: {} },
  });

  assert.equal(indexById(cards).get(7)?.md?.nameZh, "简中·Synch Realm");
  assert.deepEqual(report.appliedAliases, ["Synch Realm"]);
  assert.equal(report.staleAliases.length, 9);
  assert.equal(report.unmatchedMasterDuel.length, 0);
});

test("版本号：同样输入两次相同，输入顺序不同也相同，改动一条记录后变化", () => {
  const first = mergeCards(fixture());
  const second = mergeCards(fixture());
  const version = computeCatalogVersion(first.cards, first.banlist, first.cardStats);

  assert.match(version, new RegExp(`^[0-9a-f]{${CATALOG_VERSION_LENGTH}}$`));
  assert.equal(version, computeCatalogVersion(second.cards, second.banlist, second.cardStats));
  // 产物写成 JSON 再读回来，算出的版本号不变
  assert.equal(
    computeCatalogVersion(
      JSON.parse(JSON.stringify(first.cards)),
      JSON.parse(JSON.stringify(first.banlist)),
      JSON.parse(JSON.stringify(first.cardStats)),
    ),
    version,
  );

  const reordered = fixture();
  reordered.ygoprodeck.data.reverse();
  reordered.masterDuelRaw.reverse();
  reordered.banlist = { date: "2026-12-04", regulation: { 5: 3, 9999: 2, 3: 1, 4007: 0 } };
  const reorderedResult = mergeCards(reordered);
  assert.equal(computeCatalogVersion(reorderedResult.cards, reorderedResult.banlist, reorderedResult.cardStats), version);

  const renamed = fixture();
  renamed.ygoprodeck.data[0]!.name = "Blue-Eyes Alternative White Dragon";
  const renamedResult = mergeCards(renamed);
  assert.notEqual(computeCatalogVersion(renamedResult.cards, renamedResult.banlist, renamedResult.cardStats), version);

  const relimited = fixture();
  relimited.banlist.regulation[4007] = 1;
  const relimitedResult = mergeCards(relimited);
  assert.notEqual(computeCatalogVersion(relimitedResult.cards, relimitedResult.banlist, relimitedResult.cardStats), version);
  // 只改禁限表时，卡片库部分不变
  assert.deepEqual(relimitedResult.cards, first.cards);
});

test("数据源结构不符时抛出错误并指出是哪个数据源", () => {
  assert.throws(() => mergeCards({ ...fixture(), ygoprodeck: { data: {} } }), /数据源结构不符：YGOPRODeck/);
  assert.throws(() => mergeCards({ ...fixture(), masterDuelRaw: { data: [] } }), /数据源结构不符：master-duel-raw\.json/);
  assert.throws(() => mergeCards({ ...fixture(), banlist: { regulation: {} } }), /数据源结构不符：禁限表.*date/);
  assert.throws(
    () => mergeCards({ ...fixture(), banlist: { date: "December 4, 2026", regulation: {} } }),
    /数据源结构不符：禁限表.*date/,
  );
  assert.throws(() => mergeCards({ ...fixture(), banlist: { date: "2026-12-04" } }), /数据源结构不符：禁限表.*regulation/);
});

test("MDM 补充异画：alternateArt 条目按密码（真数据为数字字符串）解出卡号聚成补充表，重叠 / 不在卡池 / 字段非法分流进报告", () => {
  const input = fixture();
  // 给青眼补一张 YGOPRODeck 变体图（image id 4007 = 它的密码）→ MDM 里 konamiID 4007 的条目算重叠
  input.ygoprodeck.data[0] = ygoprodeckCard(BLUE_EYES, "Blue-Eyes White Dragon", {
    type: "Normal Monster",
    misc_info: [{ konami_id: 4007 }],
    card_images: [{ id: BLUE_EYES }, { id: 4007 }],
  });
  input.masterDuelMeta = [
    { _id: "zzz-second", konamiID: "20000002", alternateArt: true }, // 数字字符串密码（真数据形态）= 卡 20000002 的主图 id
    { _id: "aaa-first", konamiID: "20000002", alternateArt: true }, // 同卡第二张，字典序排前
    { _id: "mdm-covered", konamiID: 4007, alternateArt: true }, // 密码 = 已有 YGOPRODeck 变体 id（灰流丽形态），不重复算
    { _id: "mdm-unknown", konamiID: 99999999, alternateArt: true }, // 密码解不出任何 image id
    { _id: "bad/id", konamiID: 3, alternateArt: true }, // 图 id 带 URL 不安全字符
    { konamiID: 3, alternateArt: true }, // 缺 _id
    { _id: "mdm-nopass", alternateArt: true }, // 缺 konamiID
    { _id: "mdm-off", konamiID: 4, alternateArt: false }, // 非 alternateArt，整体不算
  ];

  const { mdmArtVariants, report } = mergeCards(input);

  // 键是卡号（不是密码）：密码 "20000002" = 卡 20000002 主图 id
  assert.deepEqual(mdmArtVariants, { "20000002": ["aaa-first", "zzz-second"] });
  assert.equal(report.sourceCounts.masterDuelMeta, 8);
  assert.deepEqual(report.mdmArt, { added: 2, cards: 1, duplicates: 1, unknownCards: 1, invalid: 3 });
});

test("MDM 整包缺省按无补充异画处理；不是数组时报错", () => {
  const { mdmArtVariants, report } = mergeCards(fixture());
  assert.deepEqual(mdmArtVariants, {});
  assert.deepEqual(report.mdmArt, { added: 0, cards: 0, duplicates: 0, unknownCards: 0, invalid: 0 });
  assert.equal(report.sourceCounts.masterDuelMeta, 0);

  assert.throws(() => mergeCards({ ...fixture(), masterDuelMeta: { data: [] } }), /MasterDuelMeta cards 不是数组/);
});
