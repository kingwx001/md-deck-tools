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
import { cardImageFallbackUrl } from "../../src/lib/catalog/image-sources.ts";
import { ARTWORK_CROPS, PHASH_ALGORITHM, REFERENCE_IMAGE, cardKindOfType, type PhashIndex } from "../../src/lib/image/artwork.ts";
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

/** 按卡号应答的 fetch 桩：路由给出应答的 HTTP 状态码（抛错相当于网络错误），没路由的返回卡图。
 *  记录每个地址的请求次数与同时在途数的峰值 */
function stubFetch(images: ReadonlyMap<number, Buffer>, routes: ReadonlyMap<number, (attempt: number) => number> = new Map()) {
  const requests = new Map<string, number>();
  let inFlight = 0;
  let maxInFlight = 0;
  const fetchImpl = (async (input: string | URL | Request) => {
    const url = String(input);
    const attempt = (requests.get(url) ?? 0) + 1;
    requests.set(url, attempt);
    const id = Number(/(\d+)\.jpg$/.exec(url)?.[1]);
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
    assert.equal(index.algorithm, "dct64-crop1");
    assert.deepEqual(index.reference, { source: "ygoprodeck-cards_small", width: 268, height: 391 });
    assert.deepEqual(index.crops, ARTWORK_CROPS);
    assert.deepEqual(
      index.entries.map((entry) => entry.id),
      SORTED_IDS,
    );
    for (const entry of index.entries) {
      assert.ok(isPhash(entry.hash), `${entry.id}：${entry.hash}`);
      assert.equal(entry.kind, kindOfCards(CARDS)(entry.id));
    }
    assert.deepEqual(stats, { total: 5, hashed: 5, fromCache: 0, downloaded: 5, standard: 3, pendulum: 2 });
    assert.deepEqual(checkPhashIndex(index, { count: 5, kindOf: kindOfCards(CARDS) }), []);

    // 文件内容就是索引的紧凑 JSON 加一个换行，没有时间戳
    assert.equal(await readFile(indexPath(workspace.publicDir), "utf8"), `${JSON.stringify(index)}\n`);
    // 报告（每行原文比对：lines 是数组，includes 比的是整行）
    assert.ok(elapsedMs >= 0);
    assert.ok(
      lines.includes(`pHash 索引 dct64-crop1：5 / 5 张（缓存 0，新下载 5），耗时 ${(elapsedMs / 1000).toFixed(1)} 秒`),
      lines.join("\n"),
    );
    assert.ok(lines.includes(`  标准卡 3，灵摆卡 2，写到 ${file}`), lines.join("\n"));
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
    assert.ok(firstResult.lines.includes(`  标准卡 3，灵摆卡 1，写到 ${indexPath(workspace.publicDir)}`), firstResult.lines.join("\n"));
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
    assert.equal(thirdResult.warnings.length, 1);
    const warning = thirdResult.warnings[0] ?? "";
    assert.ok(warning.startsWith(`抓取 ${imageUrl(20000004)} 失败（HTTP 503），改用 `), warning);
    assert.ok(warning.endsWith(` 的旧缓存 ${join(workspace.cacheDir, "cards_small", "20000004.jpg")}`), warning);
    assert.deepEqual(await readFile(indexPath(workspace.publicDir)), bytes);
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
    crops: { ...ARTWORK_CROPS },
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
    "卡号没有严格升序：89631139 之后出现 41546",
  ]);
  assert.deepEqual(
    checkPhashIndex({ ...good, entries: [good.entries[0]!, good.entries[0]!] }, { count: 2, kindOf }),
    ["卡号没有严格升序：41546 之后出现 41546"],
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
    assert.match(ok.stdout, /pHash 索引 dct64-crop1：5 \/ 5 张（缓存 5，新下载 0），耗时 \d+(\.\d+)? 秒/);
    assert.ok(ok.stdout.includes(`  标准卡 3，灵摆卡 2，写到 ${indexPath(workspace.publicDir)}`), ok.stdout);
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
