// 2.2 匹配测试：真索引 + 合成「MD 卡格」的命中与分档。
// 合成方式（2026-12-24 起，与 dct64-mdart1 链路同构图）：参考图 R 区（37,88–232,278）缩到 Q 窗
//   38×37，嵌进 50×78 深色框的 Q 窗位置（主区 x+8、y+18）+ UR 金缎带（在 Q 窗之外，只为贴近构图）
//   + JPEG q75——matchCell 裁 Q 窗 ↔ 索引条目裁 R 区（R/Q 分离见 artwork.ts / layout.ts）。
// 距离标定（2026-12-21 整卡缩放口径）：标准卡 483 / 灵摆卡 41546 的合成格与真索引自身距离都是 6，
//   全库次近 16——≤10 确定 / 11–16 候选 / ≥17 未识别的分档在真实数据两侧各有 4–6 位余量。
// 平移容差：真样本检测格位对卡面常有 ±1–2px 系统性偏差（分辨率升高时步长按格宽放大），曼哈顿球 r≤2
//   的偏移表在 75 格上把确认数从 32 抬到 67；新鲜噪声球内最小 12，不破确认线 10（见 SHIFT_OFFSETS 注）。

import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";

import sharp from "sharp";

import { PHASH_ALGORITHM, REFERENCE_ARTWORK_CROPS, cropRectPixels, cropRgbaPixels } from "../image/artwork.ts";
import { hammingDistance, phash } from "../image/phash.ts";
import { cellOverlayRect, cellQueryRect } from "./layout.ts";
import {
  CANDIDATE_LIMIT,
  CONFIRMED_DISTANCE_MAX,
  CONFIRMED_DISTANCE_SOFT_MAX,
  CONFIRMED_MARGIN_MIN,
  compileIndex,
  loadMatchIndex,
  matchCell,
  matchHash,
  promoteClearWinner,
  resetMatchIndexForTests,
  type MatchIndex,
} from "./match.ts";

const ROOT = path.resolve(import.meta.dirname, "../../..");
const CELL_W = 50;
const CELL_H = 78;

// ---- 合成索引 ----

/** 把位号集合变成 16 位小写 hex（位 i = 从最低位往高数第 i 位） */
function hashWithBits(bits: number[]): string {
  let value = 0n;
  for (const bit of bits) value |= 1n << BigInt(bit);
  return value.toString(16).padStart(16, "0");
}

/** 闭区间 [a, b] 的位号 */
function range(a: number, b: number): number[] {
  return Array.from({ length: b - a + 1 }, (_, i) => a + i);
}

function fixtureIndex(entries: unknown[]): Record<string, unknown> {
  return {
    algorithm: PHASH_ALGORITHM,
    reference: { source: "test", width: 268, height: 391 },
    crops: REFERENCE_ARTWORK_CROPS,
    entries,
  };
}

const QUERY = "0000000000000000";

test("compileIndex：standard 段在前保序分区，hex 拆高低两字", () => {
  const index = compileIndex(
    fixtureIndex([
      { id: 1001, kind: "standard", hash: "0000000000000001" },
      { id: 1002, kind: "pendulum", hash: hashWithBits([32]) },
      { id: 1003, kind: "standard", hash: hashWithBits([62]) },
      { id: 1004, kind: "pendulum", hash: hashWithBits([0, 62]) },
    ]),
  );
  assert.equal(index.entryCount, 4);
  assert.equal(index.standardEnd, 2, "standard 条目应排在前段且段内保序");
  assert.deepEqual(index.ids, [1001, 1003, 1002, 1004]);
  assert.deepEqual(index.arts, [null, null, null, null], "无 art 字段的条目展开为 null");
  // 16 位 hex 按位权拆成两个 32 位字，每条目 [低字, 高字]：低字 = 后 8 位 hex
  assert.deepEqual(Array.from(index.words), [
    1, 0, // 1001：bit0 → 低字
    0, 0x40000000, // 1003：bit62 → 高字 bit30
    0, 1, // 1002：bit32 → 高字 bit0
    1, 0x40000000, // 1004：bit0 + bit62
  ]);
});

test("compileIndex 防御：算法 / 裁剪比例 / 条目形状逐一拒收", () => {
  const good = [{ id: 1, kind: "standard", hash: QUERY }];
  assert.throws(() => compileIndex({ ...fixtureIndex(good), algorithm: "other" }), /algorithm/, "算法不符应拒收");
  assert.throws(
    () =>
      compileIndex({
        ...fixtureIndex(good),
        crops: { ...REFERENCE_ARTWORK_CROPS, standard: { ...REFERENCE_ARTWORK_CROPS.standard, right: 0.9 } },
      }),
    /裁剪/,
    "裁剪比例与运行时不一致应拒收（比例一改旧索引作废）",
  );
  assert.throws(() => compileIndex({ algorithm: PHASH_ALGORITHM, crops: REFERENCE_ARTWORK_CROPS }), /entries/, "缺 entries 应拒收");
  assert.throws(() => compileIndex(fixtureIndex([])), /条目/, "空索引应拒收");
  assert.throws(() => compileIndex(fixtureIndex([{ id: 1, kind: "standard", hash: "xyz" }])), /hash/);
  assert.throws(() => compileIndex(fixtureIndex([{ id: 1, kind: "promo", hash: QUERY }])), /kind/);
  assert.throws(() => compileIndex(fixtureIndex([{ id: -1, kind: "standard", hash: QUERY }])), /id/);
  assert.throws(() => compileIndex(fixtureIndex([{ id: 1.5, kind: "standard", hash: QUERY }])), /id/);
  assert.throws(() => compileIndex("nope"), /不是对象/, "非对象输入应拒收");
});

test("compileIndex：变体条目的 art 进 arts 平行数组，非法 art 拒收", () => {
  const index = compileIndex(
    fixtureIndex([
      { id: 14558127, kind: "standard", hash: QUERY },
      { id: 14558127, art: 14558128, kind: "standard", hash: hashWithBits([0]) },
      { id: 72270339, art: "67b477a7187b489cb6d1d29d", kind: "standard", hash: hashWithBits([1]) },
      { id: 1002, kind: "pendulum", hash: hashWithBits([32]) },
    ]),
  );
  assert.deepEqual(index.ids, [14558127, 14558127, 72270339, 1002]);
  assert.deepEqual(
    index.arts,
    [null, 14558128, "67b477a7187b489cb6d1d29d", null],
    "art 与 ids 平行：数字 image id 与字符串 MDM 图 id 都原样进数组",
  );
  assert.equal(index.standardEnd, 3);
  // 数字变体要为正整数；字符串变体（MDM 图 id，要拼进 imgserv 地址）只放行 URL 安全字符
  for (const bad of [0, -5, 1.5, "14558128/evil", "", "x".repeat(65)]) {
    assert.throws(
      () => compileIndex(fixtureIndex([{ id: 1, art: bad, kind: "standard", hash: QUERY }])),
      /变体/,
      `art=${JSON.stringify(bad)} 应拒收`,
    );
  }
});

test("matchHash 分档：0/10 确定、11/16 候选、17 未识别（闭边界）", () => {
  const single = (hash: string) => compileIndex(fixtureIndex([{ id: 3001, kind: "standard", hash }]));
  assert.deepEqual(matchHash(single(QUERY), QUERY), { tier: "confirmed", cardId: 3001, artId: null, distance: 0 });
  assert.deepEqual(matchHash(single(hashWithBits(range(0, 9))), QUERY), { tier: "confirmed", cardId: 3001, artId: null, distance: 10 });

  const eleven = matchHash(single(hashWithBits(range(0, 10))), QUERY);
  assert.ok(eleven.tier === "candidates", "距离 11 应为候选档");
  assert.deepEqual(eleven.candidates, [{ cardId: 3001, artId: null, distance: 11 }]);
  assert.equal(eleven.bestDistance, 11);

  const sixteen = matchHash(single(hashWithBits(range(0, 15))), QUERY);
  assert.ok(sixteen.tier === "candidates" && sixteen.bestDistance === 16, "距离 16 仍是候选（闭边界）");

  assert.deepEqual(matchHash(single(hashWithBits(range(0, 16))), QUERY), { tier: "unrecognized", bestDistance: 17 });

  assert.throws(() => matchHash(single(QUERY), "nothex-nothex-"), /哈希/, "非法查询哈希应拒收");
});

test("matchHash 确认档带 artId：最近的条目是变体时确认到该变体", () => {
  const index = compileIndex(
    fixtureIndex([
      { id: 14558127, kind: "standard", hash: hashWithBits(range(0, 8)) },
      { id: 14558127, art: 14558128, kind: "standard", hash: hashWithBits(range(0, 5)) },
    ]),
  );
  assert.deepEqual(matchHash(index, QUERY), {
    tier: "confirmed",
    cardId: 14558127,
    artId: 14558128,
    distance: 6,
  });
});

test("matchHash 候选去重：同卡主图与变体同带只留距离最小的一条，artId 随之", () => {
  const index = compileIndex(
    fixtureIndex([
      { id: 14558127, kind: "standard", hash: hashWithBits(range(0, 12)) },
      { id: 14558127, art: 14558128, kind: "standard", hash: hashWithBits(range(0, 10)) },
      { id: 14558127, art: 14558129, kind: "standard", hash: hashWithBits(range(2, 13)) },
      { id: 2002, kind: "standard", hash: hashWithBits(range(0, 10)) },
    ]),
  );
  const result = matchHash(index, QUERY);
  assert.ok(result.tier === "candidates", "最小距离 11 越过确认线 10，应为候选档");
  assert.deepEqual(result.candidates, [
    { cardId: 14558127, artId: 14558128, distance: 11 },
    { cardId: 2002, artId: null, distance: 11 },
  ], "同卡三条只留距离最小的变体条目，同距离按条目顺序稳定排序");
});

test("matchHash 候选：按距离升序、最多 5 条、距离与 hammingDistance 一致", () => {
  const entries = [
    { id: 2000, kind: "standard", hash: hashWithBits(range(0, 11)) },
    { id: 2001, kind: "standard", hash: hashWithBits(range(12, 23)) },
    { id: 2002, kind: "standard", hash: hashWithBits(range(0, 10)) },
    { id: 2003, kind: "standard", hash: hashWithBits(range(11, 21)) },
    { id: 2004, kind: "standard", hash: hashWithBits(range(22, 33)) },
    { id: 2005, kind: "standard", hash: hashWithBits(range(34, 46)) },
    { id: 2006, kind: "standard", hash: hashWithBits(range(47, 58)) },
    { id: 2007, kind: "standard", hash: hashWithBits([...range(59, 62), ...range(0, 6)]) },
  ];
  const index = compileIndex(fixtureIndex(entries));
  const result = matchHash(index, QUERY);
  assert.ok(result.tier === "candidates", "全部条目距离 ≤16，应为候选档");
  assert.equal(result.candidates.length, CANDIDATE_LIMIT, "候选应截断为前 5");
  assert.deepEqual(result.candidates.map((candidate) => candidate.distance), [11, 11, 11, 12, 12]);
  assert.deepEqual(
    result.candidates.map((candidate) => candidate.cardId),
    [2002, 2003, 2007, 2000, 2001],
    "同距离按条目顺序稳定排序",
  );
  assert.equal(result.bestDistance, 11);
  for (const candidate of result.candidates) {
    const entry = entries.find((candidate_) => candidate_.id === candidate.cardId);
    assert.ok(entry, "候选应来自索引条目");
    assert.equal(candidate.distance, hammingDistance(QUERY, entry.hash), "候选距离应与 hammingDistance 一致");
  }
});

test("matchHash range：限定灵摆段检索（灵摆双裁剪的基础）", () => {
  const index = compileIndex(
    fixtureIndex([
      { id: 1001, kind: "standard", hash: "0000000000000001" },
      { id: 1002, kind: "pendulum", hash: hashWithBits([32]) },
      { id: 1003, kind: "standard", hash: hashWithBits([62]) },
      { id: 1004, kind: "pendulum", hash: hashWithBits([0, 62]) },
    ]),
  );
  assert.deepEqual(matchHash(index, hashWithBits([62])), { tier: "confirmed", cardId: 1003, artId: null, distance: 0 });
  assert.deepEqual(
    matchHash(index, hashWithBits([62]), { start: index.standardEnd, end: index.entryCount }),
    { tier: "confirmed", cardId: 1004, artId: null, distance: 1 },
    "限定灵摆段后应命中灵摆条目而不是标准段",
  );
});

// ---- 显著领先升级（镜碎等工艺卡面的候选档回确认档通道） ----

const candidatesResult = (distances: [number, number], artIds: [number | null, number | null] = [null, null]) => ({
  tier: "candidates" as const,
  bestDistance: Math.min(...distances),
  candidates: distances.map((distance, i) => ({ cardId: 9000 + i, distance, artId: artIds[i] })),
});

test("promoteClearWinner：第一名 ≤14 且领先 ≥3 直接确认，artId 随之透传", () => {
  const promoted = promoteClearWinner(candidatesResult([11, 15]));
  assert.deepEqual(promoted, { tier: "confirmed", cardId: 9000, distance: 11, artId: null });
  const withArt = promoteClearWinner(candidatesResult([14, 17], [14558128, null]));
  assert.deepEqual(withArt, { tier: "confirmed", cardId: 9000, distance: 14, artId: 14558128 }, "边界：14/17 恰好过线");
});

test("promoteClearWinner：不够格的候选保持原样（边界逐一拒升）", () => {
  const unchanged = (result: ReturnType<typeof candidatesResult>, why: string) => {
    const out = promoteClearWinner(result);
    assert.strictEqual(out, result, why);
  };
  unchanged(candidatesResult([CONFIRMED_DISTANCE_SOFT_MAX + 1, CONFIRMED_DISTANCE_SOFT_MAX + 4]), "第一名 15 越过软线 14");
  unchanged(candidatesResult([12, 14]), `领先 ${CONFIRMED_MARGIN_MIN - 1} 位不够（近似卡对打平的形状）`);
  unchanged(
    { tier: "candidates", bestDistance: 12, candidates: [{ cardId: 9000, distance: 12, artId: null }] },
    "只有一个候选没有第二名可比",
  );
  assert.strictEqual(promoteClearWinner({ tier: "confirmed", cardId: 1, distance: 0, artId: null }).tier, "confirmed");
  assert.strictEqual(promoteClearWinner({ tier: "unrecognized", bestDistance: 30 }).tier, "unrecognized");
});

// ---- 加载器（注入 readFile 支撑的 fetch，走真索引） ----

/** Buffer 不在 DOM BodyInit 类型里（TS 5.7 泛型化 TypedArray 后 Uint8Array<ArrayBufferLike> 也不合），
 * 复制成 Uint8Array<ArrayBuffer> 再交给 Response */
function toBody(bytes: Buffer): Uint8Array<ArrayBuffer> {
  return new Uint8Array(bytes);
}

test("loadMatchIndex：真索引、并发去重、失败不缓存可重试", async () => {
  const INDEX_PATH = path.join(ROOT, "public/data/phash-index.json");
  let bytes: Buffer | undefined;
  let calls = 0;
  const fileFetch: typeof fetch = async () => {
    calls += 1;
    bytes ??= await readFile(INDEX_PATH);
    return new Response(toBody(bytes), { headers: { "content-type": "application/json" } });
  };

  resetMatchIndexForTests();
  const index = await loadMatchIndex({ fetch: fileFetch });
  assert.ok(index.entryCount >= 14000, `真索引应有 14000+ 条目（卡池会漂移，2026-12-21 时 14735），实际 ${index.entryCount}`);
  assert.ok(index.entryCount - index.standardEnd >= 100, "灵摆条目应有数百条（标定时 390）");
  assert.equal(calls, 1);

  resetMatchIndexForTests();
  calls = 0;
  const [a, b] = await Promise.all([loadMatchIndex({ fetch: fileFetch }), loadMatchIndex({ fetch: fileFetch })]);
  assert.equal(calls, 1, "并发调用应共享一次 fetch");
  assert.strictEqual(a, b);

  resetMatchIndexForTests();
  const failing: typeof fetch = async () => new Response("boom", { status: 500 });
  await assert.rejects(() => loadMatchIndex({ fetch: failing }), /500/, "HTTP 失败应拒绝且带状态码");
  calls = 0;
  const retried = await loadMatchIndex({ fetch: fileFetch });
  assert.equal(calls, 1, "失败后 session 应清空，可重试");
  assert.ok(retried.entryCount >= 14000);
  resetMatchIndexForTests();
});

// ---- 真索引 + 合成「截图卡格」 ----

let cachedBytes: Buffer | undefined;
const fileFetch: typeof fetch = async () => {
  cachedBytes ??= await readFile(path.join(ROOT, "public/data/phash-index.json"));
  return new Response(toBody(cachedBytes), { headers: { "content-type": "application/json" } });
};

let sharedIndex: Promise<MatchIndex> | undefined;
function realIndex(): Promise<MatchIndex> {
  sharedIndex ??= (async () => {
    resetMatchIndexForTests();
    const index = await loadMatchIndex({ fetch: fileFetch });
    return index;
  })();
  return sharedIndex;
}

/** MD 框合成格：参考图 R 区（37,88–232,278）缩到 Q 窗 38×37，嵌进 50×78 深色框的 Q 窗位置
 *  （主区 x+8、y+18），叠 UR 金缎带（在 Q 窗之外，只为贴近 MD 构图），整体 JPEG q75。
 *  与 2026-12-24 标定后的匹配链路同构图：matchCell 裁 Q 窗 ↔ 索引条目裁 R 区。 */
async function syntheticCell(imagePath: string): Promise<Uint8ClampedArray> {
  const art = await sharp(imagePath)
    .extract({ left: 37, top: 88, width: 195, height: 190 })
    .resize(38, 37, { fit: "fill", kernel: "lanczos3" })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const frame = new Uint8ClampedArray(CELL_W * CELL_H * 4);
  for (let i = 0; i < CELL_W * CELL_H; i += 1) {
    frame[i * 4] = 40;
    frame[i * 4 + 1] = 40;
    frame[i * 4 + 2] = 40;
    frame[i * 4 + 3] = 255;
  }
  const q = cellQueryRect("main", { x: 0, y: 0, width: CELL_W, height: CELL_H });
  assert.deepEqual(q, { x: 8, y: 18, width: 38, height: 37 });
  for (let y = 0; y < q.height; y += 1) {
    for (let x = 0; x < q.width; x += 1) {
      const to = ((q.y + y) * CELL_W + q.x + x) * 4;
      const from = (y * q.width + x) * 4;
      frame[to] = art.data[from];
      frame[to + 1] = art.data[from + 1];
      frame[to + 2] = art.data[from + 2];
    }
  }
  const ribbon = cellOverlayRect("main", { x: 0, y: 0, width: CELL_W, height: CELL_H }, "ribbon");
  assert.ok(ribbon, "主区应有缎带区");
  for (let y = ribbon.y; y < ribbon.y + ribbon.height; y += 1) {
    for (let x = ribbon.x; x < ribbon.x + ribbon.width; x += 1) {
      const offset = (y * CELL_W + x) * 4;
      frame[offset] = 212;
      frame[offset + 1] = 175;
      frame[offset + 2] = 55;
      frame[offset + 3] = 255;
    }
  }
  const jpeg = await sharp(Buffer.from(frame.buffer, frame.byteOffset, frame.length), {
    raw: { width: CELL_W, height: CELL_H, channels: 4 },
  }).jpeg({ quality: 75 }).toBuffer();
  const { data, info } = await sharp(jpeg).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.equal(info.width, CELL_W);
  assert.equal(info.height, CELL_H);
  return new Uint8ClampedArray(data.buffer, data.byteOffset, data.length);
}

/** 灵摆版 MD 框合成格：灵摆卡的卡面插图区在参考图上更高（含刻度尺上沿），
 *  截格侧走 REFERENCE_ARTWORK_CROPS.pendulum 比例窗（50×78 格 → (8,9) 34×39），
 *  所以嵌入灵摆 R 区（42,44–227,241）缩到 34×39、放在 (8,9)，其余同 syntheticCell。 */
async function syntheticPendulumCell(imagePath: string): Promise<Uint8ClampedArray> {
  const art = await sharp(imagePath)
    .extract({ left: 42, top: 44, width: 185, height: 197 })
    .resize(34, 39, { fit: "fill", kernel: "lanczos3" })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const frame = new Uint8ClampedArray(CELL_W * CELL_H * 4);
  for (let i = 0; i < CELL_W * CELL_H; i += 1) {
    frame[i * 4] = 40;
    frame[i * 4 + 1] = 40;
    frame[i * 4 + 2] = 40;
    frame[i * 4 + 3] = 255;
  }
  const box = cropRectPixels(CELL_W, CELL_H, REFERENCE_ARTWORK_CROPS.pendulum);
  assert.deepEqual(box, { x: 8, y: 9, width: 34, height: 39 });
  for (let y = 0; y < box.height; y += 1) {
    for (let x = 0; x < box.width; x += 1) {
      const to = ((box.y + y) * CELL_W + box.x + x) * 4;
      const from = (y * box.width + x) * 4;
      frame[to] = art.data[from];
      frame[to + 1] = art.data[from + 1];
      frame[to + 2] = art.data[from + 2];
    }
  }
  const ribbon = cellOverlayRect("main", { x: 0, y: 0, width: CELL_W, height: CELL_H }, "ribbon");
  assert.ok(ribbon, "主区应有缎带区");
  for (let y = ribbon.y; y < ribbon.y + ribbon.height; y += 1) {
    for (let x = ribbon.x; x < ribbon.x + ribbon.width; x += 1) {
      const offset = (y * CELL_W + x) * 4;
      frame[offset] = 212;
      frame[offset + 1] = 175;
      frame[offset + 2] = 55;
      frame[offset + 3] = 255;
    }
  }
  const jpeg = await sharp(Buffer.from(frame.buffer, frame.byteOffset, frame.length), {
    raw: { width: CELL_W, height: CELL_H, channels: 4 },
  }).jpeg({ quality: 75 }).toBuffer();
  const { data, info } = await sharp(jpeg).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.equal(info.width, CELL_W);
  assert.equal(info.height, CELL_H);
  return new Uint8ClampedArray(data.buffer, data.byteOffset, data.length);
}

const referenceCellCache = new Map<number, Promise<Uint8ClampedArray>>();
async function referenceCellOrNull(id: number): Promise<Uint8ClampedArray | null> {
  const source = path.join(ROOT, `scripts/.cache/cards_small/${id}.jpg`);
  if (!existsSync(source)) return null;
  let pending = referenceCellCache.get(id);
  if (!pending) {
    pending = syntheticCell(source);
    referenceCellCache.set(id, pending);
  }
  return pending;
}

test("matchCell：标准卡合成格（缩放+JPEG+缎带）确认档命中 483", async (t) => {
  const pixels = await referenceCellOrNull(483);
  if (!pixels) {
    t.skip("需要 scripts/.cache/cards_small 参考图缓存（pnpm data:phash 生成）");
    return;
  }
  const result = matchCell(await realIndex(), "main", pixels, CELL_W, CELL_H);
  assert.ok(
    result.tier === "confirmed",
    `应确认命中，实际 ${JSON.stringify(result)}（探针标定：自身距离 6，全库次近 16）`,
  );
  assert.equal(result.cardId, 483);
  assert.ok(result.distance <= CONFIRMED_DISTANCE_MAX);
});

test("matchCell：灵摆卡合成格确认档命中 41546（灵摆裁剪距离更小）", async (t) => {
  // 灵摆卡构图不同：插图区在卡面更高处，必须用灵摆版合成格
  const source = path.join(ROOT, "scripts/.cache/cards_small/41546.jpg");
  const pixels = existsSync(source) ? await syntheticPendulumCell(source) : null;
  if (!pixels) {
    t.skip("需要 scripts/.cache/cards_small 参考图缓存（pnpm data:phash 生成）");
    return;
  }
  const result = matchCell(await realIndex(), "main", pixels, CELL_W, CELL_H);
  assert.ok(
    result.tier === "confirmed",
    `应确认命中，实际 ${JSON.stringify(result)}（探针标定：灵摆裁剪自身距离 6，标准裁剪最近 16——双裁剪取较小是命中前提）`,
  );
  assert.equal(result.cardId, 41546);
  assert.ok(result.distance <= CONFIRMED_DISTANCE_MAX);
});

/** 把格内容整体平移 (dx,dy)，越界补黑——模拟检测格位与卡面的 ±1–2px 系统性错位 */
function shiftCellContent(pixels: Uint8ClampedArray, dx: number, dy: number): Uint8ClampedArray {
  const shifted = new Uint8ClampedArray(pixels.length);
  for (let y = 0; y < CELL_H; y += 1) {
    const sy = y - dy;
    if (sy < 0 || sy >= CELL_H) continue;
    for (let x = 0; x < CELL_W; x += 1) {
      const sx = x - dx;
      if (sx < 0 || sx >= CELL_W) continue;
      const to = (y * CELL_W + x) * 4;
      const from = (sy * CELL_W + sx) * 4;
      shifted[to] = pixels[from];
      shifted[to + 1] = pixels[from + 1];
      shifted[to + 2] = pixels[from + 2];
      shifted[to + 3] = 255;
    }
  }
  return shifted;
}

test("matchCell 平移容差：内容错位 (2,0) 的格仍确认命中 483（offset 0 单独够不着）", async (t) => {
  const base = await referenceCellOrNull(483);
  if (!base) {
    t.skip("需要 scripts/.cache/cards_small 参考图缓存（pnpm data:phash 生成）");
    return;
  }
  const index = await realIndex();
  const shifted = shiftCellContent(base, 2, 0);
  const crop = cropRgbaPixels(shifted, CELL_W, CELL_H, cellQueryRect("main", { x: 0, y: 0, width: CELL_W, height: CELL_H }));
  const atZero = matchHash(index, phash(crop.data, crop.width, crop.height), { start: 0, end: index.standardEnd });
  assert.ok(
    atZero.tier !== "confirmed",
    `内容错位 2px 后 offset 0 不应确认（否则测不到容差），实际 ${JSON.stringify(atZero)}`,
  );

  const result = matchCell(index, "main", shifted, CELL_W, CELL_H);
  assert.ok(result.tier === "confirmed", `平移容差应救回错位格，实际 ${JSON.stringify(result)}`);
  assert.equal(result.cardId, 483);
});

/** xorshift32 确定性噪声格（探针标定：偏移 0 全库最小距离 18；平移搜索下 14，仍够不着候选档 13） */
function noiseCell(): Uint8ClampedArray {
  const pixels = new Uint8ClampedArray(CELL_W * CELL_H * 4);
  let state = 0x20261221 >>> 0;
  const next = (): number => {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return state & 255;
  };
  for (let i = 0; i < CELL_W * CELL_H; i += 1) {
    pixels[i * 4] = next();
    pixels[i * 4 + 1] = next();
    pixels[i * 4 + 2] = next();
    pixels[i * 4 + 3] = 255;
  }
  return pixels;
}

test("matchCell：噪声格进不了确认档（候选线放宽后允许带假候选，确认线 10 不变）", async () => {
  const result = matchCell(await realIndex(), "main", noiseCell(), CELL_W, CELL_H);
  assert.ok(result.tier !== "confirmed", `噪声格不应被自动确认，实际 ${JSON.stringify(result)}`);
  assert.ok(
    result.bestDistance >= 12,
    `平移容差标定（2026-12-21 探针）：曼哈顿球 r≤2 下新鲜噪声最小 12、确认线 10 留 2 位余量；本格实测 14，实际 ${result.bestDistance}`,
  );
});

test("性能：约 1.5 万条目真索引单卡匹配 < 50ms", async (t) => {
  const pixels = await referenceCellOrNull(483);
  if (!pixels) {
    t.skip("需要 scripts/.cache/cards_small 参考图缓存（pnpm data:phash 生成）");
    return;
  }
  const index = await realIndex();
  assert.ok(index.entryCount >= 14000, `条目 ${index.entryCount} 应 ≥ 14000`);
  matchCell(index, "main", noiseCell(), CELL_W, CELL_H); // 预热：排除首调噪声，量流水线稳态
  const start = performance.now();
  matchCell(index, "main", pixels, CELL_W, CELL_H);
  const elapsed = performance.now() - start;
  assert.ok(elapsed < 50, `单卡匹配 ${elapsed.toFixed(2)}ms 应 < 50ms`);
});
