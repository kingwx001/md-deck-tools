// 构建脚本的测试：用四个本地副本当数据源，验证产物内容、版本号稳定性，
// 以及数据源失败时以非零退出码结束且不碰已有产物。命令行入口用子进程真跑一遍。
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { CATALOG_PATHS } from "../../src/lib/catalog/paths.ts";
import type { CatalogBanlist, CatalogCard, CatalogCardStats } from "../../src/lib/catalog/types.ts";
import { buildCards } from "./build-cards.ts";
import { computeCatalogVersion } from "./merge-cards.ts";
import { SOURCES } from "./sources.ts";

const CLI = fileURLToPath(new URL("../build-cards.ts", import.meta.url));
const PROJECT_ROOT = fileURLToPath(new URL("../../", import.meta.url));

const YGOPRODECK_FIXTURE = {
  data: [
    {
      id: 89631139,
      name: "Blue-Eyes White Dragon",
      type: "Normal Monster",
      frameType: "normal",
      race: "Dragon",
      attribute: "LIGHT",
      level: 8,
      atk: 3000,
      def: 2500,
      misc_info: [{ konami_id: 4007 }],
      card_images: [{ id: 89631139 }, { id: 89631140 }, { id: 89631141 }],
    },
    { id: 20000002, name: "Marina, Princess of Sunflowers", type: "Effect Monster", frameType: "effect", misc_info: [{ konami_id: 11 }], card_images: [{ id: 20000002 }] },
    { id: 20000003, name: "Mariña, Princess of Sunflowers", type: "Effect Monster", frameType: "effect", misc_info: [{ konami_id: 12 }], card_images: [{ id: 20000003 }] },
    { id: 20000004, name: "Linkuriboh", type: "Link Monster", frameType: "link", misc_info: [{ konami_id: 22 }], card_images: [{ id: 20000004 }] },
  ],
};
const MASTER_DUEL_FIXTURE = [
  { title: "Blue-Eyes White Dragon (Master Duel)", en_name: "Blue-Eyes White Dragon", sc_name: "青眼白龙", rarity: "UR", sc_text: "以高攻击力著称的传说之龙。" },
  { title: "Ghost (Master Duel)", en_name: "Ghost", sc_name: "幽灵", rarity: "N", sc_text: "未匹配到卡片库的条目。" },
];
const BANLIST_FIXTURE = { date: "2026-12-04", regulation: { 4007: 0, 22: 1, 9999: 2 } };
const MDM_META_FIXTURE = [
  { _id: "zzz-linkuriboh", konamiID: "20000004", alternateArt: true }, // 数字字符串密码（真数据形态）= 卡 20000004 的主图 id
  { _id: "aaa-linkuriboh", konamiID: "20000004", alternateArt: true }, // 同卡第二张，字典序排前
  { _id: "mdm-dup", konamiID: 89631140, alternateArt: true }, // 密码 = 已有 YGOPRODeck 变体 image id，不重复算
  { _id: "mdm-unknown", konamiID: 99999999, alternateArt: true }, // 密码解不出任何 image id
  { _id: "bad/id", konamiID: 89631139, alternateArt: true }, // 图 id 带 URL 不安全字符
  { _id: "mdm-off", konamiID: "20000004", alternateArt: false }, // 非 alternateArt，整体不算
];

type Workspace = { dir: string; publicDir: string; cacheDir: string; env: Record<string, string> };

async function withWorkspace(context: TestContext, run: (workspace: Workspace) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "mdt-build-cards-"));
  try {
    const sources = join(dir, "sources");
    await mkdir(sources);
    const write = async (name: string, value: unknown) => {
      await writeFile(join(sources, name), JSON.stringify(value), "utf8");
      return join(sources, name);
    };
    const [ygoprodeck, masterDuel, banlist, mdmMeta] = await Promise.all([
      write("cardinfo.json", YGOPRODECK_FIXTURE),
      write("master-duel-raw.json", MASTER_DUEL_FIXTURE),
      write("banlist.json", BANLIST_FIXTURE),
      write("mdm-meta-cards.json", MDM_META_FIXTURE),
    ]);
    await run({
      dir,
      publicDir: join(dir, "public"),
      cacheDir: join(dir, "cache"),
      env: {
        [SOURCES.ygoprodeck.env]: ygoprodeck,
        [SOURCES.masterDuel.env]: masterDuel,
        [SOURCES.banlist.env]: banlist,
        [SOURCES.mdmMeta.env]: mdmMeta,
      },
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const offlineFetch = (async () => {
  throw new Error("不应发起请求");
}) as typeof fetch;

const failingFetch = (async () => new Response("error", { status: 503 })) as typeof fetch;

const noop = () => {};

const artifactPaths = (publicDir: string) => ({
  cards: join(publicDir, CATALOG_PATHS.cards),
  banlist: join(publicDir, CATALOG_PATHS.banlist),
  cardTexts: join(publicDir, CATALOG_PATHS.cardTexts),
  cardStats: join(publicDir, CATALOG_PATHS.cardStats),
  manifest: join(publicDir, CATALOG_PATHS.manifest),
});

/** 三个产物的内容与修改时间，用来证明失败的那次构建没有碰它们 */
async function snapshot(publicDir: string) {
  const result: Record<string, { content: string; mtimeMs: number }> = {};
  for (const [name, path] of Object.entries(artifactPaths(publicDir))) {
    result[name] = { content: await readFile(path, "utf8"), mtimeMs: (await stat(path)).mtimeMs };
  }
  return result;
}

test("写出 cards.json、banlist.json、card-texts.json、manifest.json，并输出构建报告", async (context) => {
  await withWorkspace(context, async ({ publicDir, cacheDir, env }) => {
    const lines: string[] = [];
    const { manifest, files, report } = await buildCards({
      publicDir,
      cacheDir,
      env,
      fetch: offlineFetch,
      now: () => new Date("2026-12-21T08:00:00Z"),
      log: (line) => lines.push(line),
    });

    assert.deepEqual(files, [
      ...Object.values(artifactPaths(publicDir)),
      join(cacheDir, "art-variants.json"),
      join(cacheDir, "mdm-art-variants.json"),
    ]);
    assert.deepEqual(JSON.parse(await readFile(artifactPaths(publicDir).manifest, "utf8")), {
      version: manifest.version,
      generatedAt: "2026-12-21T08:00:00.000Z",
      cardCount: 4,
      mdCardCount: 1,
      banlist: { source: "master-duel", date: "2026-12-04", entries: 2 },
    });
    assert.match(manifest.version, /^[0-9a-f]{16}$/);

    const cards = JSON.parse(await readFile(artifactPaths(publicDir).cards, "utf8")) as CatalogCard[];
    assert.deepEqual(
      cards.map((card) => card.id),
      [20000002, 20000003, 20000004, 89631139],
    );
    assert.deepEqual(cards[3], {
      id: 89631139,
      name: "Blue-Eyes White Dragon",
      type: "Normal Monster",
      extra: false,
      konamiId: 4007,
      md: { rarity: "UR", nameJa: null, nameZh: "青眼白龙" },
    });
    // 不在 MD 卡池的卡保留，额外卡组的卡带标记
    assert.equal(cards[2]?.md, null);
    assert.equal(cards[2]?.extra, true);
    // 同名导致歧义的卡不连接
    assert.equal(cards[0]?.md, null);
    assert.equal(cards[1]?.md, null);

    const banlist = JSON.parse(await readFile(artifactPaths(publicDir).banlist, "utf8")) as CatalogBanlist;
    assert.deepEqual(banlist, { source: "master-duel", date: "2026-12-04", limits: { "20000004": 1, "89631139": 0 } });
    // 版本号由落盘的内容算出
    const cardStats = JSON.parse(await readFile(artifactPaths(publicDir).cardStats, "utf8")) as Record<string, CatalogCardStats>;
    assert.equal(computeCatalogVersion(cards, banlist, cardStats), manifest.version);

    // 卡面数值：连上 MD 的通常怪带七维；没有维度数据的卡落全 null 元组
    assert.deepEqual(cardStats, {
      "20000002": [null, null, null, null, null, null, null],
      "20000003": [null, null, null, null, null, null, null],
      "20000004": [null, null, null, null, null, null, null],
      "89631139": ["Dragon", "LIGHT", 8, 3000, 2500, null, null],
    });

    // 卡文：连上的 MD 主条目带 sc_text；没连上（20000004）或歧义未连接（20000002/20000003）的卡不出现
    const texts = JSON.parse(await readFile(artifactPaths(publicDir).cardTexts, "utf8")) as Record<string, string>;
    assert.deepEqual(texts, { "89631139": "以高攻击力著称的传说之龙。" });

    // 变体表写进缓存目录：只含进卡片库且有变体的卡，image id 升序
    const artVariants = JSON.parse(await readFile(join(cacheDir, "art-variants.json"), "utf8")) as Record<string, number[]>;
    assert.deepEqual(artVariants, { "89631139": [89631140, 89631141] });

    // MDM 补充异画表：键是卡号（密码 "20000004" = 主图 id，解出卡 20000004），图 id 字典序；重叠 / 不在卡池 / 非法只进报告
    const mdmArtVariants = JSON.parse(await readFile(join(cacheDir, "mdm-art-variants.json"), "utf8")) as Record<string, string[]>;
    assert.deepEqual(mdmArtVariants, { "20000004": ["aaa-linkuriboh", "zzz-linkuriboh"] });
    assert.deepEqual(report.mdmArt, { added: 2, cards: 1, duplicates: 1, unknownCards: 1, invalid: 1 });

    // 报告列出未匹配、重名、没有对应卡号的禁限条目
    assert.ok(lines.includes(`卡片库 ${manifest.version}（生成于 2026-12-21T08:00:00.000Z）`), lines.join("\n"));
    assert.ok(lines.includes("  卡片 4 张：Master Duel 卡池 1 张，额外卡组 1 张"), lines.join("\n"));
    assert.ok(lines.includes("  禁限表 master-duel · 2026-12-04：2 条（禁止 1、限制 1、准限制 0）"), lines.join("\n"));
    assert.ok(lines.includes("  卡牌文本 1 条：MD 卡池的简中效果文本"), lines.join("\n"));
    assert.ok(lines.includes("  卡面数值 4 条：种族 / 属性 / 等级 / 攻守 / 连接 / 刻度"), lines.join("\n"));
    assert.ok(lines.includes("  变体卡图 1 张卡：MD 异画 / 出框参考图 id（build-phash 据此加算变体哈希）"), lines.join("\n"));
    assert.ok(lines.includes("  MDM 补充异画 2 张图 / 1 张卡：与 YGOPRODeck 变体重叠 1、不在卡池 1、字段非法 1"), lines.join("\n"));
    assert.ok(lines.includes("  未匹配的 MD 条目（1）"), lines.join("\n"));
    assert.ok(lines.includes("    Ghost (Master Duel)：卡片库里没有叫 Ghost 的卡"), lines.join("\n"));
    assert.ok(lines.includes("  英文名相同的记录（1）"), lines.join("\n"));
    assert.ok(lines.includes("    marina, princess of sunflowers：Marina, Princess of Sunflowers（20000002） / Mariña, Princess of Sunflowers（20000003）"), lines.join("\n"));
    assert.ok(lines.includes("  禁限表里没有对应卡号的条目（1）"), lines.join("\n"));
    assert.ok(lines.includes("    Konami ID 9999（限 2）"), lines.join("\n"));
    assert.equal(report.stats.mdCardCount, 1);

    // 本地副本进了缓存
    assert.equal(JSON.parse(await readFile(join(cacheDir, SOURCES.banlist.cacheKey), "utf8")).date, "2026-12-04");
  });
});

test("连续两次构建 version 相同而生成时间不同；改动一条记录后 version 变化；刷新失败时回退旧缓存", async (context) => {
  await withWorkspace(context, async ({ publicDir, cacheDir, env }) => {
    const first = await buildCards({ publicDir, cacheDir, env, fetch: offlineFetch, log: noop, now: () => new Date("2026-12-21T08:00:00Z") });
    // 不带环境变量：四个数据源都从缓存读
    const second = await buildCards({ publicDir, cacheDir, fetch: offlineFetch, log: noop, now: () => new Date("2026-12-22T08:00:00Z") });
    assert.equal(second.manifest.version, first.manifest.version);
    assert.equal(second.manifest.generatedAt, "2026-12-22T08:00:00.000Z");

    const changed = {
      ...YGOPRODECK_FIXTURE,
      data: YGOPRODECK_FIXTURE.data.map((card) =>
        card.id === 89631139 ? { ...card, name: "Blue-Eyes Alternative White Dragon" } : card,
      ),
    };
    await writeFile(env[SOURCES.ygoprodeck.env] ?? "", JSON.stringify(changed), "utf8");
    const third = await buildCards({ publicDir, cacheDir, env, fetch: offlineFetch, log: noop });
    assert.notEqual(third.manifest.version, first.manifest.version);
    assert.equal(third.manifest.mdCardCount, 0);

    // 变体卡图变化不改变版本号（版本只由卡片库 / 禁限表 / 卡面数值决定）：在 third 的记录上加一个变体
    const variantChanged = {
      ...changed,
      data: changed.data.map((card) =>
        card.id === 89631139 ? { ...card, card_images: [...card.card_images, { id: 89631142 }] } : card,
      ),
    };
    await writeFile(env[SOURCES.ygoprodeck.env] ?? "", JSON.stringify(variantChanged), "utf8");
    const fourth = await buildCards({ publicDir, cacheDir, env, fetch: offlineFetch, log: noop });
    assert.equal(fourth.manifest.version, third.manifest.version);
    assert.deepEqual(JSON.parse(await readFile(join(cacheDir, "art-variants.json"), "utf8")), {
      "89631139": [89631140, 89631141, 89631142],
    });

    // --refresh 抓不到新数据：告警、用旧缓存完成构建
    const warnings: string[] = [];
    const refreshed = await buildCards({ publicDir, cacheDir, refresh: true, fetch: failingFetch, log: noop, onWarning: (message) => warnings.push(message) });
    assert.equal(refreshed.manifest.version, third.manifest.version);
    // 四个数据源各告警一次；先后取决于文件读取完成顺序，不固定
    assert.equal(warnings.length, 4);
    assert.ok(warnings.some((message) => /YGOPRODeck cardinfo：重新抓取失败（HTTP 503），改用 .* 的旧缓存/.test(message)), warnings.join("\n"));
    assert.ok(warnings.some((message) => /yaml-yugi-limit-regulation master-duel：重新抓取失败（GitHub Pages 失败（HTTP 503）/.test(message)), warnings.join("\n"));
    assert.ok(warnings.some((message) => /yaml-yugi master-duel-raw：/.test(message)), warnings.join("\n"));
  });
});

test("数据源取不到时构建失败并指出是哪个数据源，已有产物保持原样", async (context) => {
  await withWorkspace(context, async ({ publicDir, cacheDir, env }) => {
    await buildCards({ publicDir, cacheDir, env, fetch: offlineFetch, log: noop });
    const before = await snapshot(publicDir);
    const unreachable = "http://192.0.2.1/banlist.json";

    await assert.rejects(
      buildCards({ publicDir, cacheDir, env: { ...env, [SOURCES.banlist.env]: unreachable }, fetch: failingFetch, log: noop }),
      /yaml-yugi-limit-regulation master-duel：获取 http:\/\/192\.0\.2\.1\/banlist\.json 失败（HTTP 503）/,
    );
    assert.deepEqual(await snapshot(publicDir), before);
    assert.deepEqual((await readdir(join(publicDir, "data"))).sort(), ["banlist.json", "card-stats.json", "card-texts.json", "cards.json", "manifest.json"]);

    // 两个数据源同时失败时两个原因都报出来
    const other = "http://192.0.2.2/master-duel-raw.json";
    await assert.rejects(
      buildCards({
        publicDir,
        cacheDir,
        env: { ...env, [SOURCES.banlist.env]: unreachable, [SOURCES.masterDuel.env]: other },
        fetch: failingFetch,
        log: noop,
      }),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /yaml-yugi master-duel-raw：获取 http:\/\/192\.0\.2\.2\/master-duel-raw\.json 失败（HTTP 503）/);
        assert.match(error.message, /yaml-yugi-limit-regulation master-duel：获取 http:\/\/192\.0\.2\.1\/banlist\.json 失败（HTTP 503）/);
        return true;
      },
    );
    assert.deepEqual(await snapshot(publicDir), before);

    // 还没有产物时失败：不留下任何文件
    const fresh = join(publicDir, "fresh");
    await assert.rejects(buildCards({ publicDir: fresh, cacheDir, env: { ...env, [SOURCES.banlist.env]: unreachable }, fetch: failingFetch, log: noop }));
    await assert.rejects(stat(artifactPaths(fresh).cards));
  });
});

test("数据源内容不对时带数据源名字报错，不写产物", async (context) => {
  await withWorkspace(context, async ({ dir, publicDir, cacheDir, env }) => {
    const broken = join(dir, "broken.json");
    await writeFile(broken, "<html>502 Bad Gateway</html>", "utf8");
    await assert.rejects(
      buildCards({ publicDir, cacheDir, env: { ...env, [SOURCES.ygoprodeck.env]: broken }, fetch: offlineFetch, log: noop }),
      /YGOPRODeck cardinfo：内容不是合法的 JSON/,
    );

    const wrongShape = join(dir, "wrong-shape.json");
    await writeFile(wrongShape, JSON.stringify({ data: [] }), "utf8");
    await assert.rejects(
      buildCards({ publicDir, cacheDir, env: { ...env, [SOURCES.masterDuel.env]: wrongShape }, fetch: offlineFetch, log: noop }),
      /数据源结构不符：master-duel-raw\.json/,
    );

    const missing = join(dir, "missing.json");
    await assert.rejects(
      buildCards({ publicDir, cacheDir, env: { ...env, [SOURCES.banlist.env]: missing }, fetch: offlineFetch, log: noop }),
      /yaml-yugi-limit-regulation master-duel：读取本地副本 .*missing\.json 失败/,
    );

    await assert.rejects(stat(artifactPaths(publicDir).manifest));
  });
});

test("命令行：成功时退出码 0 并打印报告；失败时退出码 1 且产物不变；参数不认识时退出码 2", async (context) => {
  await withWorkspace(context, async ({ dir, publicDir, cacheDir, env }) => {
    const run = (overrides: Record<string, string>, ...args: string[]) =>
      spawnSync(process.execPath, [CLI, "--public-dir", publicDir, ...args], {
        cwd: PROJECT_ROOT,
        encoding: "utf8",
        env: { ...process.env, ...env, MDT_CACHE_DIR: cacheDir, ...overrides },
      });

    const ok = run({});
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /卡片库 [0-9a-f]{16}（生成于 \d{4}-\d{2}-\d{2}T/);
    assert.match(ok.stdout, /禁限表 master-duel · 2026-12-04：2 条/);
    const before = await snapshot(publicDir);

    const failed = run({
      [SOURCES.banlist.env]: join(dir, "missing-banlist.json"),
      [SOURCES.masterDuel.env]: join(dir, "missing-md.json"),
    });
    assert.equal(failed.status, 1);
    assert.match(failed.stderr, /构建失败：/);
    assert.match(failed.stderr, /yaml-yugi master-duel-raw：读取本地副本/);
    assert.match(failed.stderr, /yaml-yugi-limit-regulation master-duel：读取本地副本/);
    assert.deepEqual(await snapshot(publicDir), before);

    const badArg = run({}, "--nope");
    assert.equal(badArg.status, 2);
    assert.match(badArg.stderr, /不认识的参数：--nope/);
  });
});
