// pHash 构建的测试：用 sharp 合成的卡图喂给注入的 fetch，验证索引内容、自检、失败处理与产物可复现。
// 命令行入口用子进程真跑一遍，参考图预先放进缓存，不联网。
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { CATALOG_PATHS } from "../../src/lib/catalog/paths.ts";
import { cardImageFallbackUrl, mdmArtHashUrl } from "../../src/lib/catalog/image-sources.ts";
import { PHASH_ALGORITHM, REFERENCE_ARTWORK_CROPS, REFERENCE_IMAGE, cardKindOfType, type PhashIndex } from "../../src/lib/image/artwork.ts";
import { hammingDistance, isPhash } from "../../src/lib/image/phash.ts";
import { DOWNLOAD_RETRIES, buildPhashIndex, checkPhashIndex, hashCardImage, type BuildPhashOptions } from "./build-phash.ts";

const CLI = fileURLToPath(new URL("../build-phash.ts", import.meta.url));
const PROJECT_ROOT = fileURLToPath(new URL("../../", import.meta.url));

type CardRef = { id: number; type: string };

/** 卡片库里只用得到卡号与类型：标准卡三张、灵摆卡两张，故意不按卡号顺序给 */
const CARDS: CardRef[] = [
  { id: 89631139, type: "Normal Monster" },
  { id: 41546, type: "Pendulum Effect Monster" },
  { id: 20000004, type: "Link Monster" },
  { id: 368382, type: "Pendulum Effect Monster" },
  { id: 71808988, type: "Synchro Monster" },
];
const SORTED_IDS = [41546, 368382, 20000004, 71808988, 89631139];

const imageUrl = cardImageFallbackUrl;
const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** 合成一张参考图尺寸的卡图：几十组频率、相位由 seed 决定的正弦条纹叠加，频谱像真实插图一样宽。
 *  （只激发少数几个频率的图不行：DCT 系数的中位数落在 0 附近，接近零的系数会被压缩噪声随机翻转，
 *  实测这种图缩小一半再重编码的距离能到 8，而 1,800 张真实卡图最大只有 6。）seed 不同图就不同 */
function renderCard(seed: number): Promise<Buffer> {
  const { width, height } = REFERENCE_IMAGE;
  let state = ((seed + 1) * 0x9e3779b9) >>> 0;
  const random = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 2 ** 32);
  const layers = Array.from({ length: 24 }, () => ({
    // 整张图上横向 0.5–6.5 个周期、纵向 0.5–8.5 个周期，能量都落在 8×8 的低频块里
    fx: 0.5 + Math.floor(random() * 6),
    fy: 0.5 + Math.floor(random() * 8),
    phase: random() * 2 * Math.PI,
    amplitude: 0.4 + random() * 0.6,
    channel: Math.floor(random() * 3),
  }));
  const waves = layers.map((layer) => ({
    ...layer,
    sinX: Array.from({ length: width }, (_, x) => Math.sin((2 * Math.PI * layer.fx * x) / width)),
    cosX: Array.from({ length: width }, (_, x) => Math.cos((2 * Math.PI * layer.fx * x) / width)),
  }));
  const amplitudeSum = [0, 0, 0];
  for (const layer of layers) amplitudeSum[layer.channel] += layer.amplitude;
  const rgba = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const value = [0, 0, 0];
      for (const wave of waves) {
        const b = (2 * Math.PI * wave.fy * y) / height + wave.phase;
        value[wave.channel] += wave.amplitude * (wave.sinX[x] * Math.cos(b) + wave.cosX[x] * Math.sin(b));
      }
      const offset = (y * width + x) * 4;
      for (let channel = 0; channel < 3; channel += 1) {
        rgba[offset + channel] = 128 + (127 * value[channel]) / amplitudeSum[channel];
      }
      rgba[offset + 3] = 255;
    }
  }
  return sharp(rgba, { raw: { width, height, channels: 4 } }).jpeg({ quality: 90 }).toBuffer();
}

const renderAll = async (cards: readonly CardRef[]) =>
  new Map(await Promise.all(cards.map(async (card, position) => [card.id, await renderCard(position)] as const)));

/** 按图 id 应答的 fetch 桩：路由给出应答的 HTTP 状态码（抛错相当于网络错误），没路由的返回卡图。
 *  YGOPRODeck 地址从 …/{id}.jpg 提数字 image id，imgserv 地址从 …/mdm/card/{artId}? 提字符串图 id。
 *  记录每个地址的请求次数与同时在途数的峰值 */
function stubFetch(
  images: ReadonlyMap<number | string, Buffer>,
  routes: ReadonlyMap<number | string, (attempt: number) => number> = new Map(),
) {
  const requests = new Map<string, number>();
  let inFlight = 0;
  let maxInFlight = 0;
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = String(input);
    const attempt = (requests.get(url) ?? 0) + 1;
    requests.set(url, attempt);
    const mdmMatch = /\/mdm\/card\/([A-Za-z0-9_-]+)\?/.exec(url);
    const id: number | string = mdmMatch?.[1] ?? Number(/(\d+)\.jpg$/.exec(url)?.[1]);
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    try {
      await delay(5);
      const status = routes.get(id)?.(attempt) ?? 200;
      if (status >= 400) return new Response("error", { status });
      const image = images.get(id);
      assert.ok(image, `没有为 ${id} 准备卡图`);
      return new Response(new Uint8Array(image), { status });
    } finally {
      inFlight -= 1;
    }
  }) as typeof fetch;
  return { fetch: fetchImpl, requests, maxInFlight: () => maxInFlight };
}

type Workspace = { dir: string; publicDir: string; cacheDir: string };

async function withWorkspace(context: TestContext, cards: readonly CardRef[], run: (workspace: Workspace) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "mdt-build-phash-"));
  try {
    const publicDir = join(dir, "public");
    const cacheDir = join(dir, "cache");
    await writeCards(publicDir, cards);
    await run({ dir, publicDir, cacheDir });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

async function writeCards(publicDir: string, cards: readonly CardRef[]) {
  await mkdir(join(publicDir, "data"), { recursive: true });
  await writeFile(join(publicDir, CATALOG_PATHS.cards), JSON.stringify(cards), "utf8");
}

const indexPath = (publicDir: string) => join(publicDir, CATALOG_PATHS.phashIndex);

const kindOfCards =
  (cards: readonly CardRef[]) =>
  (id: number): PhashIndex["entries"][number]["kind"] =>
    cardKindOfType(cards.find((card) => card.id === id)?.type ?? "");

/** 在工作区里构建：不等重试间隔，收集日志与告警 */
async function build(
  workspace: Pick<Workspace, "publicDir" | "cacheDir">,
  fetch: typeof globalThis.fetch,
  options: Omit<BuildPhashOptions, "publicDir" | "cacheDir" | "fetch" | "retryDelayMs" | "log"> = {},
) {
  const lines: string[] = [];
  const warnings: string[] = [];
  const result = await buildPhashIndex({
    publicDir: workspace.publicDir,
    cacheDir: workspace.cacheDir,
    fetch,
    retryDelayMs: 0,
    log: (line) => lines.push(line),
    onWarning: (message) => warnings.push(message),
    ...options,
  });
  return { ...result, lines, warnings };
}

test("写出索引：带算法标识与两套裁剪比例，条目按卡号升序，灵摆卡标记为 pendulum", async (context) => {
  await withWorkspace(context, CARDS, async (workspace) => {
    const images = await renderAll(CARDS);
    const stub = stubFetch(images);
    const { index, file, missing, stats, elapsedMs, lines } = await build(workspace, stub.fetch);

    assert.equal(file, indexPath(workspace.publicDir));
    assert.deepEqual(missing, []);
    assert.equal(index.algorithm, PHASH_ALGORITHM);
    assert.equal(index.algorithm, "dct64-mdart1");
    assert.deepEqual(index.reference, { source: "ygoprodeck-cards_small", width: 268, height: 391 });
    assert.deepEqual(index.crops, REFERENCE_ARTWORK_CROPS);
    assert.deepEqual(
      index.entries.map((entry) => entry.id),
      SORTED_IDS,
    );
    for (const entry of index.entries) {
      assert.ok(isPhash(entry.hash), `${entry.id}：${entry.hash}`);
      assert.equal(entry.kind, kindOfCards(CARDS)(entry.id));
    }
    assert.deepEqual(stats, { total: 5, hashed: 5, fromCache: 0, downloaded: 5, standard: 3, pendulum: 2, variants: 0 });
    assert.deepEqual(checkPhashIndex(index, { count: 5, kindOf: kindOfCards(CARDS) }), []);

    // 文件内容就是索引的紧凑 JSON 加一个换行，没有时间戳
    assert.equal(await readFile(indexPath(workspace.publicDir), "utf8"), `${JSON.stringify(index)}\n`);
    // 报告（每行原文比对：lines 是数组，includes 比的是整行）
    assert.ok(elapsedMs >= 0);
    assert.ok(
      lines.includes(`pHash 索引 dct64-mdart1：5 / 5 张图（缓存 0，新下载 5），耗时 ${(elapsedMs / 1000).toFixed(1)} 秒`),
      lines.join("\n"),
    );
    assert.ok(lines.includes(`  标准卡 3，灵摆卡 2，变体哈希 0 条，写到 ${file}`), lines.join("\n"));
    assert.ok(lines.includes("  已处理 5 / 5"), lines.join("\n"));
    // 每张图只请求了一次，地址是备用图源（请求顺序跟着卡片库，不要求升序，所以比对象）
    assert.deepEqual(
      Object.fromEntries(stub.requests),
      Object.fromEntries(SORTED_IDS.map((id) => [imageUrl(id), 1])),
    );
    // 下载的图原样进了缓存
    assert.deepEqual(await readFile(join(workspace.cacheDir, "cards_small", "89631139.jpg")), images.get(89631139));
    const meta = JSON.parse(await readFile(join(workspace.cacheDir, "cards_small", "89631139.jpg.meta.json"), "utf8"));
    assert.equal(meta.url, imageUrl(89631139));
    assert.equal(meta.status, 200);
  });
});

test("参考图 404 的卡跳过并在报告里列出，不重试；重跑时走缓存、产物逐字节相同；刷新失败时回退旧缓存并告警", async (context) => {
  await withWorkspace(context, CARDS, async (workspace) => {
    const images = await renderAll(CARDS);
    const notFound = () => 404;
    const first = stubFetch(images, new Map([[368382, notFound]]));
    const firstResult = await build(workspace, first.fetch);

    assert.deepEqual(firstResult.missing, [{ id: 368382, error: `抓取 ${imageUrl(368382)} 失败（HTTP 404），且没有可用的缓存` }]);
    assert.deepEqual(
      firstResult.index.entries.map((entry) => entry.id),
      [41546, 20000004, 71808988, 89631139],
    );
    assert.equal(first.requests.get(imageUrl(368382)), 1);
    assert.ok(firstResult.lines.includes("  没有参考图、已跳过的卡（1）：368382"), firstResult.lines.join("\n"));
    assert.ok(firstResult.lines.includes(`  标准卡 3，灵摆卡 1，变体哈希 0 条，写到 ${indexPath(workspace.publicDir)}`), firstResult.lines.join("\n"));
    const bytes = await readFile(indexPath(workspace.publicDir));

    // 404 没进缓存，所以只有它会再请求一次
    const second = stubFetch(images, new Map([[368382, notFound]]));
    const secondResult = await build(workspace, second.fetch);
    assert.deepEqual([...second.requests.keys()], [imageUrl(368382)]);
    assert.equal(secondResult.stats.fromCache, 4);
    assert.equal(secondResult.stats.downloaded, 0);
    assert.deepEqual(await readFile(indexPath(workspace.publicDir)), bytes);

    // --refresh 全部重新下载，其中一张一直 503：重试 3 次后改用旧缓存，索引不变
    const refreshed = stubFetch(images, new Map([[368382, notFound], [20000004, () => 503]]));
    const thirdResult = await build(workspace, refreshed.fetch, { refresh: true });
    assert.equal(refreshed.requests.size, 5);
    assert.equal(refreshed.requests.get(imageUrl(20000004)), DOWNLOAD_RETRIES + 1);
    // 三条告警：两张变体表都缺失（本用例都没写）+ 503 回退旧缓存
    assert.equal(thirdResult.warnings.length, 3);
    assert.ok(thirdResult.warnings.some((message) => /变体表 .*art-variants\.json 读不到/.test(message)), thirdResult.warnings.join("\n"));
    assert.ok(thirdResult.warnings.some((message) => /补充异画表 .*mdm-art-variants\.json 读不到/.test(message)), thirdResult.warnings.join("\n"));
    const warning = thirdResult.warnings.find((message) => message.includes("改用 ")) ?? "";
    assert.ok(warning.startsWith(`抓取 ${imageUrl(20000004)} 失败（HTTP 503），改用 `), warning);
    assert.ok(warning.endsWith(` 的旧缓存 ${join(workspace.cacheDir, "cards_small", "20000004.jpg")}`), warning);
    assert.deepEqual(await readFile(indexPath(workspace.publicDir)), bytes);
  });
});

test("变体参考图：变体表里的每张变体加算一条带 art 的条目，（卡号, 变体）升序；变体 404 只跳过该变体；变体表缺失时告警按无变体继续", async (context) => {
  await withWorkspace(context, CARDS, async (workspace) => {
    // 变体表：89631139 两张异画、20000004 一张；89631140 与 20000005 的图不存在（404）
    await mkdir(workspace.cacheDir, { recursive: true });
    await writeFile(
      join(workspace.cacheDir, "art-variants.json"),
      JSON.stringify({ "89631139": [89631140, 89631141], "20000004": [20000005] }),
      "utf8",
    );
    const images = new Map(await renderAll(CARDS));
    images.set(89631141, await renderCard(99));
    const routes = new Map<number, (attempt: number) => number>([[89631140, () => 404], [20000005, () => 404]]);
    const stub = stubFetch(images, routes);
    const { index, missing, stats, lines } = await build(workspace, stub.fetch);

    // 主条目在前、变体按 image id 升序；变体条目的 kind 沿用主卡
    assert.deepEqual(
      index.entries.map((entry) => [entry.id, entry.art ?? null]),
      [
        [41546, null],
        [368382, null],
        [20000004, null],
        [71808988, null],
        [89631139, null],
        [89631139, 89631141],
      ],
    );
    const variantEntry = index.entries[5] ?? {};
    assert.equal(variantEntry.kind, "standard");
    assert.ok(isPhash(variantEntry.hash ?? ""));
    assert.notEqual(variantEntry.hash, index.entries[4]?.hash);
    assert.deepEqual(checkPhashIndex(index, { count: 6, kindOf: kindOfCards(CARDS) }), []);

    // 404 的变体只跳过自己，报告里带 image id
    assert.deepEqual(
      missing.map((card) => [card.id, card.art ?? null]),
      [
        [89631139, 89631140],
        [20000004, 20000005],
      ],
    );
    assert.deepEqual(stats, { total: 8, hashed: 6, fromCache: 0, downloaded: 6, standard: 3, pendulum: 2, variants: 1 });
    assert.ok(lines.some((line) => /pHash 索引 dct64-mdart1：6 \/ 8 张图（缓存 0，新下载 6）/.test(line)), lines.join("\n"));
    assert.ok(lines.includes("  没有参考图、已跳过的卡（2）：89631139/89631140 20000004/20000005"), lines.join("\n"));

    // 变体瞬时故障 → 整个构建失败，不写索引；错误里带 卡号/变体 image id。
    // 换一个新的缓存目录，并把变体表放进去（否则会按无变体继续，也就不会有失败）
    const cacheBroken = join(workspace.dir, "cache-broken");
    await mkdir(cacheBroken, { recursive: true });
    await writeFile(
      join(cacheBroken, "art-variants.json"),
      JSON.stringify({ "89631139": [89631140, 89631141], "20000004": [20000005] }),
      "utf8",
    );
    const brokenVariant = stubFetch(
      images,
      new Map([[89631141, () => 500], [89631140, () => 404], [20000005, () => 404]]),
    );
    await assert.rejects(
      build({ publicDir: workspace.publicDir, cacheDir: cacheBroken }, brokenVariant.fetch),
      (error: unknown) => {
        assert.ok(error instanceof Error);
        assert.match(error.message, /1 张参考图取不到或解不开，本次不写索引/);
        assert.match(error.message, /89631139\/89631141：抓取 .*cards_small\/89631141\.jpg 失败（HTTP 500）/);
        return true;
      },
    );

    // 两张变体表都缺失：各告警一次，按无变体继续，只算主图
    const noTableDir = join(workspace.dir, "cache-no-table");
    await mkdir(noTableDir, { recursive: true });
    const noTable = stubFetch(images, routes);
    const noTableResult = await build({ publicDir: workspace.publicDir, cacheDir: noTableDir }, noTable.fetch);
    assert.equal(noTableResult.index.entries.length, 5);
    assert.equal(noTableResult.index.entries.filter((entry) => entry.art !== undefined).length, 0);
    assert.equal(noTableResult.warnings.length, 2);
    assert.ok(noTableResult.warnings.some((message) => /变体表 .*art-variants\.json 读不到/.test(message)), noTableResult.warnings.join("\n"));
    assert.ok(noTableResult.warnings.some((message) => /补充异画表 .*mdm-art-variants\.json 读不到/.test(message)), noTableResult.warnings.join("\n"));
  });
});

test("MDM 补充异画参考图：字符串变体走 imgserv 且缓存成 webp，（卡号, 变体）排序数字在前字符串字典序在后", async (context) => {
  await withWorkspace(context, CARDS, async (workspace) => {
    // 两张表都给：89631139 一张数字异画加两张 MDM 异画（故意乱序给出），20000004 一张取不到的 MDM 异画
    await mkdir(workspace.cacheDir, { recursive: true });
    await writeFile(join(workspace.cacheDir, "art-variants.json"), JSON.stringify({ "89631139": [89631141] }), "utf8");
    await writeFile(
      join(workspace.cacheDir, "mdm-art-variants.json"),
      JSON.stringify({ "89631139": ["mdm-second", "mdm-first"], "20000004": ["mdm-gone"] }),
      "utf8",
    );
    const images = new Map<number | string, Buffer>([
      ...(await renderAll(CARDS)),
      [89631141, await renderCard(99)],
      ["mdm-first", await renderCard(101)],
      ["mdm-second", await renderCard(102)],
    ]);
    const stub = stubFetch(images, new Map<number | string, (attempt: number) => number>([["mdm-gone", () => 404]]));
    const { index, missing, stats, lines } = await build(workspace, stub.fetch);

    // 主条目在前，同卡号先数字变体再字符串变体（字典序）；变体条目的 kind 沿用主卡
    assert.deepEqual(
      index.entries.map((entry) => [entry.id, entry.art ?? null]),
      [
        [41546, null],
        [368382, null],
        [20000004, null],
        [71808988, null],
        [89631139, null],
        [89631139, 89631141],
        [89631139, "mdm-first"],
        [89631139, "mdm-second"],
      ],
    );
    assert.equal(index.entries[7]?.kind, "standard");
    assert.notEqual(index.entries[7]?.hash, index.entries[6]?.hash);
    assert.deepEqual(checkPhashIndex(index, { count: 8, kindOf: kindOfCards(CARDS) }), []);

    // 请求的是 imgserv 的哈希宽度地址；404 的变体只跳过自己，报告里带 卡号/图 id
    assert.equal(stub.requests.get(mdmArtHashUrl("mdm-first")), 1);
    assert.equal(stub.requests.get(mdmArtHashUrl("mdm-gone")), 1);
    assert.deepEqual(missing, [
      { id: 20000004, art: "mdm-gone", error: `抓取 ${mdmArtHashUrl("mdm-gone")} 失败（HTTP 404），且没有可用的缓存` },
    ]);
    assert.deepEqual(stats, { total: 9, hashed: 8, fromCache: 0, downloaded: 8, standard: 3, pendulum: 2, variants: 3 });
    assert.ok(lines.includes("  没有参考图、已跳过的卡（1）：20000004/mdm-gone"), lines.join("\n"));
    assert.ok(lines.includes(`  标准卡 3，灵摆卡 2，变体哈希 3 条，写到 ${indexPath(workspace.publicDir)}`), lines.join("\n"));

    // MDM 图缓存成 webp，后缀跟图源走
    assert.deepEqual(await readFile(join(workspace.cacheDir, "cards_small", "mdm-first.webp")), images.get("mdm-first"));
    const meta = JSON.parse(await readFile(join(workspace.cacheDir, "cards_small", "mdm-first.webp.meta.json"), "utf8"));
    assert.equal(meta.url, mdmArtHashUrl("mdm-first"));
    assert.equal(meta.status, 200);
  });
});

test("变体表内容非法时带路径报错", async (context) => {
  await withWorkspace(context, CARDS, async (workspace) => {
    await mkdir(workspace.cacheDir, { recursive: true });
    await writeFile(join(workspace.cacheDir, "art-variants.json"), JSON.stringify(["not an object"]), "utf8");
    const offline = (async () => {
      throw new Error("不应发起请求");
    }) as typeof fetch;
    await assert.rejects(
      build(workspace, offline),
      /变体表 .*\/art-variants\.json 不是对象；先运行 pnpm data:build 重新生成$/,
    );

    // MDM 补充异画表同样处理：数字表换成合法空对象，让报错落在 MDM 表上
    await writeFile(join(workspace.cacheDir, "art-variants.json"), JSON.stringify({}), "utf8");
    await writeFile(join(workspace.cacheDir, "mdm-art-variants.json"), JSON.stringify(["not an object"]), "utf8");
    await assert.rejects(
      build(workspace, offline),
      /MDM 补充异画表 .*\/mdm-art-variants\.json 不是对象；先运行 pnpm data:build 重新生成$/,
    );
  });
});

test("网络错误或 5xx 先重试：重试后成功就正常收录，仍失败则构建失败且已有索引不动；解不开的图算失败且不留缓存", async (context) => {
  await withWorkspace(context, CARDS, async (workspace) => {
    const images = await renderAll(CARDS);
    // 第一次 500、重试成功
    const flaky = stubFetch(images, new Map([[71808988, (attempt) => (attempt === 1 ? 500 : 200)]]));
    const flakyResult = await build(workspace, flaky.fetch);
    assert.equal(flaky.requests.get(imageUrl(71808988)), 2);
    assert.deepEqual(flakyResult.missing, []);
    assert.deepEqual(
      flakyResult.index.entries.map((entry) => entry.id),
      SORTED_IDS,
    );
    const bytes = await readFile(indexPath(workspace.publicDir), "utf8");
    const mtimeMs = (await stat(indexPath(workspace.publicDir))).mtimeMs;

    // 卡片库多了一张图源一直 500 的卡：重试 3 次后放弃，本次不写索引
    const extra: CardRef = { id: 12345, type: "Spell Card" };
    await writeCards(workspace.publicDir, [...CARDS, extra]);
    const broken = stubFetch(images, new Map([[12345, () => 500]]));
    await assert.rejects(build(workspace, broken.fetch), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(
        error.message,
        `1 张参考图取不到或解不开，本次不写索引（重跑会从缓存续上）：\n` +
          `  12345：抓取 ${imageUrl(12345)} 失败（HTTP 500），且没有可用的缓存`,
      );
      return true;
    });
    assert.equal(broken.requests.get(imageUrl(12345)), DOWNLOAD_RETRIES + 1);
    // 其余的卡走缓存，没有再请求
    assert.deepEqual([...broken.requests.keys()], [imageUrl(12345)]);
    assert.equal(await readFile(indexPath(workspace.publicDir), "utf8"), bytes);
    assert.equal((await stat(indexPath(workspace.publicDir))).mtimeMs, mtimeMs);

    // 网络错误一样重试
    const offline = stubFetch(images, new Map([[12345, () => { throw new TypeError("fetch failed"); }]]));
    await assert.rejects(build(workspace, offline.fetch), (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(
        error.message,
        `1 张参考图取不到或解不开，本次不写索引（重跑会从缓存续上）：\n` +
          `  12345：抓取 ${imageUrl(12345)} 失败（fetch failed），且没有可用的缓存`,
      );
      return true;
    });
    assert.equal(offline.requests.get(imageUrl(12345)), DOWNLOAD_RETRIES + 1);

    // 图源用 200 回了一张解不开的东西：算瞬时故障，并且不把它留在缓存里
    const corrupt = stubFetch(new Map([...images, [12345, Buffer.from("<html>not a jpeg</html>")]]));
    await assert.rejects(build(workspace, corrupt.fetch), /1 张参考图取不到或解不开，本次不写索引（重跑会从缓存续上）：\n {2}12345：解码或计算失败：/);
    await assert.rejects(stat(join(workspace.cacheDir, "cards_small", "12345.jpg")));
    assert.equal((await stat(indexPath(workspace.publicDir))).mtimeMs, mtimeMs);
  });
});

test("一张参考图都取不到时不写索引", async (context) => {
  await withWorkspace(context, CARDS, async (workspace) => {
    const allMissing = stubFetch(new Map(), new Map(CARDS.map((card) => [card.id, () => 404])));
    await assert.rejects(build(workspace, allMissing.fetch), /一张参考图都没取到，本次不写索引$/);
    await assert.rejects(stat(indexPath(workspace.publicDir)));
  });
});

test("同时在途的下载数不超过设定的并发数", async (context) => {
  const cards: CardRef[] = Array.from({ length: 12 }, (_, position) => ({ id: 1000 + position, type: "Effect Monster" }));
  await withWorkspace(context, cards, async (workspace) => {
    const images = await renderAll(cards);
    const three = stubFetch(images);
    const { stats } = await build(workspace, three.fetch, { concurrency: 3 });
    assert.equal(stats.hashed, 12);
    assert.ok(three.maxInFlight() <= 3, `最大在途 ${three.maxInFlight()}`);
    assert.ok(three.maxInFlight() >= 2, `最大在途 ${three.maxInFlight()}`);

    // 并发数小于 1 时按 1 处理
    const single = stubFetch(images);
    await build({ ...workspace, cacheDir: join(workspace.dir, "cache-single") }, single.fetch, { concurrency: 0 });
    assert.equal(single.maxInFlight(), 1);
  });
});

test("同一张图的哈希可复现；等比缩小一半再按 JPEG 质量 70 重编码后汉明距离不超过 6", async () => {
  const image = await renderCard(0);
  const hash = await hashCardImage(image, "standard");
  assert.ok(isPhash(hash));
  assert.equal(await hashCardImage(new Uint8Array(image), "standard"), hash);

  const reencoded = await sharp(image).resize({ width: REFERENCE_IMAGE.width / 2 }).jpeg({ quality: 70 }).toBuffer();
  const distance = hammingDistance(hash, await hashCardImage(reencoded, "standard"));
  assert.ok(distance <= 6, `汉明距离 ${distance}`);

  // 标准卡与灵摆卡裁的区域不同；不同的图哈希不同
  assert.notEqual(await hashCardImage(image, "pendulum"), hash);
  assert.notEqual(await hashCardImage(await renderCard(1), "standard"), hash);
  await assert.rejects(hashCardImage(new Uint8Array([1, 2, 3]), "standard"));
});

test("自检能发现条目数、哈希格式、灵摆类别与卡号顺序的问题", () => {
  const kindOf = kindOfCards(CARDS);
  const good: PhashIndex = {
    algorithm: PHASH_ALGORITHM,
    reference: { ...REFERENCE_IMAGE },
    crops: { ...REFERENCE_ARTWORK_CROPS },
    entries: [
      { id: 41546, kind: "pendulum", hash: "0000000000000000" },
      { id: 89631139, kind: "standard", hash: "ffffffffffffffff" },
    ],
  };
  assert.deepEqual(checkPhashIndex(good, { count: 2, kindOf }), []);

  // 第二条的哈希是大写的，也不算合格
  const broken: PhashIndex = {
    ...good,
    entries: [
      { id: 89631139, kind: "standard", hash: "xyz" },
      { id: 41546, kind: "standard", hash: "FFFFFFFFFFFFFFFF" },
    ],
  };
    assert.deepEqual(checkPhashIndex(broken, { count: 3, kindOf }), [
      "条目数 2 不等于取得参考图的卡片数 3",
      `89631139 的哈希 "xyz" 不是 16 位十六进制`,
      `41546 的哈希 "FFFFFFFFFFFFFFFF" 不是 16 位十六进制`,
      "41546 的类别是 standard，应为 pendulum",
      "条目没有按（卡号, 变体）升序：89631139 之后出现 41546",
    ]);
  assert.deepEqual(
    checkPhashIndex({ ...good, entries: [good.entries[0]!, good.entries[0]!] }, { count: 2, kindOf }),
    ["条目没有按（卡号, 变体）升序：41546 之后出现 41546"],
  );
  // 同卡号的变体：主条目必须最前，变体 image id 严格升序
  const variants: PhashIndex = {
    ...good,
    entries: [
      { id: 41546, kind: "pendulum", hash: "3333333333333333" },
      { id: 89631139, kind: "standard", hash: "0000000000000000" },
      { id: 89631139, art: 89631140, kind: "standard", hash: "1111111111111111" },
      { id: 89631139, art: 89631141, kind: "standard", hash: "2222222222222222" },
    ],
  };
  assert.deepEqual(checkPhashIndex(variants, { count: 4, kindOf }), []);
  const unsortedVariants: PhashIndex = {
    ...variants,
    entries: [
      { id: 89631139, art: 89631141, kind: "standard", hash: "1111111111111111" },
      { id: 89631139, art: 89631140, kind: "standard", hash: "2222222222222222" },
    ],
  };
  assert.deepEqual(checkPhashIndex(unsortedVariants, { count: 2, kindOf }), [
    "条目没有按（卡号, 变体）升序：89631139/89631141 之后出现 89631139/89631140",
  ]);
  // 主条目排在变体后面也不合格
  const mainAfterVariant: PhashIndex = {
    ...variants,
    entries: [
      { id: 89631139, art: 89631140, kind: "standard", hash: "1111111111111111" },
      { id: 89631139, kind: "standard", hash: "0000000000000000" },
    ],
  };
  assert.deepEqual(checkPhashIndex(mainAfterVariant, { count: 2, kindOf }), [
    "条目没有按（卡号, 变体）升序：89631139/89631140 之后出现 89631139",
  ]);
  // 非法 art 值
  assert.deepEqual(
    checkPhashIndex({ ...variants, entries: [{ id: 89631139, art: -1, kind: "standard", hash: "0000000000000000" }] }, { count: 1, kindOf }),
    ["89631139 的变体 image id -1 不是正整数"],
  );
  // 字符串变体（MDM 补充异画）：数字变体在前，字符串按字典序在后
  const mdmVariants: PhashIndex = {
    ...variants,
    entries: [
      { id: 41546, kind: "pendulum", hash: "3333333333333333" },
      { id: 89631139, kind: "standard", hash: "0000000000000000" },
      { id: 89631139, art: 89631140, kind: "standard", hash: "1111111111111111" },
      { id: 89631139, art: "mdm-a", kind: "standard", hash: "2222222222222222" },
      { id: 89631139, art: "mdm-b", kind: "standard", hash: "4444444444444444" },
    ],
  };
  assert.deepEqual(checkPhashIndex(mdmVariants, { count: 5, kindOf }), []);
  assert.deepEqual(
    checkPhashIndex(
      {
        ...mdmVariants,
        entries: [
          { id: 89631139, art: "mdm-b", kind: "standard", hash: "2222222222222222" },
          { id: 89631139, art: "mdm-a", kind: "standard", hash: "4444444444444444" },
        ],
      },
      { count: 2, kindOf },
    ),
    ["条目没有按（卡号, 变体）升序：89631139/mdm-b 之后出现 89631139/mdm-a"],
  );
  // 非法字符串 art 值（含 URL 不安全字符）
  assert.deepEqual(
    checkPhashIndex({ ...variants, entries: [{ id: 89631139, art: "bad/id", kind: "standard", hash: "0000000000000000" }] }, { count: 1, kindOf }),
    [`89631139 的 MDM 变体图 id "bad/id" 不是 URL 安全的 id`],
  );
});

test("卡片库读不到或内容不对时带路径报错，不发请求、不写索引", async (context) => {
  await withWorkspace(context, CARDS, async (workspace) => {
    const offline = (async () => {
      throw new Error("不应发起请求");
    }) as typeof fetch;

    await assert.rejects(
      build({ ...workspace, publicDir: join(workspace.dir, "nowhere") }, offline),
      /读不到卡片库 .*\/cards\.json（ENOENT.*）；先运行 pnpm data:build$/,
    );
    const cardsPath = join(workspace.publicDir, CATALOG_PATHS.cards);
    await writeFile(cardsPath, "{}", "utf8");
    await assert.rejects(build(workspace, offline), /卡片库 .*\/cards\.json 的内容不是数组；先运行 pnpm data:build$/);
    await writeFile(cardsPath, JSON.stringify([{ id: 89631139 }, { type: "Normal Monster" }]), "utf8");
    await assert.rejects(build(workspace, offline), /卡片库 .*\/cards\.json 第 1 条缺卡号或类型$/);
    await assert.rejects(stat(indexPath(workspace.publicDir)));
  });
});

test("命令行：成功时退出码 0；失败时退出码 1 且索引不变；参数不认识时退出码 2", async (context) => {
  await withWorkspace(context, CARDS, async (workspace) => {
    // 参考图预先放进缓存，命令行不会联网
    const imagesDir = join(workspace.cacheDir, "cards_small");
    await mkdir(imagesDir, { recursive: true });
    for (const [id, image] of await renderAll(CARDS)) {
      await writeFile(join(imagesDir, `${id}.jpg`), image);
    }
    const run = (overrides: Record<string, string>, ...args: string[]) =>
      spawnSync(process.execPath, [CLI, "--public-dir", workspace.publicDir, ...args], {
        cwd: PROJECT_ROOT,
        encoding: "utf8",
        env: { ...process.env, MDT_CACHE_DIR: workspace.cacheDir, ...overrides },
      });

    const ok = run({});
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /pHash 索引 dct64-mdart1：5 \/ 5 张图（缓存 5，新下载 0），耗时 \d+(\.\d+)? 秒/);
    assert.ok(ok.stdout.includes(`  标准卡 3，灵摆卡 2，变体哈希 0 条，写到 ${indexPath(workspace.publicDir)}`), ok.stdout);
    const bytes = await readFile(indexPath(workspace.publicDir));

    // 卡片库没了
    await rm(join(workspace.publicDir, CATALOG_PATHS.cards));
    const failed = run({});
    assert.equal(failed.status, 1);
    assert.match(failed.stderr, /构建失败：读不到卡片库 .*\/cards\.json（ENOENT.*）；先运行 pnpm data:build/);
    assert.deepEqual(await readFile(indexPath(workspace.publicDir)), bytes);

    const badArg = run({}, "--nope");
    assert.equal(badArg.status, 2);
    assert.match(badArg.stderr, /不认识的参数：--nope/);
    assert.match(badArg.stderr, /用法：pnpm data:phash \[--refresh\] \[--public-dir <目录>\]/);
    const missingValue = run({}, "--public-dir");
    assert.equal(missingValue.status, 2);
    assert.match(missingValue.stderr, /--public-dir 后面要跟目录/);
  });
});
