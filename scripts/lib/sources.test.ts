// 数据源读取流程的测试：缓存优先、抓取失败回退旧缓存、本地副本播种缓存、禁限表的 GitHub API 备用链。
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { readCached } from "./fetch-cache.ts";
import { BANLIST_API_DIR, loadSource, SOURCES } from "./sources.ts";

/** 按地址应答的 fetch 桩：字符串表示 200 的正文，数字表示失败的状态码；没登记的地址一律 404 */
function stubFetch(routes: Record<string, string | number>) {
  const calls: Array<{ url: string; headers: Record<string, string> | undefined }> = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    const target = String(url);
    calls.push({ url: target, headers: init?.headers as Record<string, string> | undefined });
    const route = routes[target];
    if (route === undefined) return new Response("not found", { status: 404 });
    if (typeof route === "number") return new Response("error", { status: route });
    return new Response(route, { status: 200 });
  }) as typeof fetch;
  return { fetch: fetchImpl, calls };
}

/** 一调用就抛错的 fetch：用来证明某次读取没有碰网络 */
const offlineFetch = (async () => {
  throw new Error("不应发起请求");
}) as typeof fetch;

async function withTempDir(context: TestContext, run: (dir: string) => Promise<void>) {
  const dir = await mkdtemp(join(tmpdir(), "mdt-sources-"));
  try {
    await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const YGOPRODECK = SOURCES.ygoprodeck;
const BANLIST = SOURCES.banlist;
const BANLIST_API_CURRENT = `${BANLIST_API_DIR}current.vector.json`;
const VECTOR = JSON.stringify({ date: "2026-12-04", regulation: { 4007: 0 } });

test("缓存优先：第一次抓取并写入缓存，之后不再发请求", async (context) => {
  await withTempDir(context, async (cacheDir) => {
    const { fetch, calls } = stubFetch({ [YGOPRODECK.url]: '{"data":[]}' });
    const options = { cacheDir, env: {}, fetch };

    const first = await loadSource(YGOPRODECK, options);
    assert.equal(first.url, YGOPRODECK.url);
    assert.equal(first.body, '{"data":[]}');
    assert.equal(first.cachedAt, null);
    assert.equal(first.warning, null);
    assert.equal(calls.length, 1);

    const cached = await readCached(YGOPRODECK.url, { cacheDir, cacheKey: YGOPRODECK.cacheKey });
    assert.ok(cached);
    assert.equal(cached.body, '{"data":[]}');
    assert.equal(cached.filePath, join(cacheDir, YGOPRODECK.cacheKey));

    const second = await loadSource(YGOPRODECK, { cacheDir, env: {}, fetch: offlineFetch });
    assert.equal(second.body, '{"data":[]}');
    assert.equal(second.url, null);
    assert.equal(second.cachedAt, cached.cachedAt);
    assert.equal(second.warning, null);
  });
});

test("没有缓存且抓取失败时抛出带数据源名字的错误；刷新失败时回退旧缓存并告警", async (context) => {
  await withTempDir(context, async (cacheDir) => {
    const failing = stubFetch({ [YGOPRODECK.url]: 500 });
    await assert.rejects(
      loadSource(YGOPRODECK, { cacheDir, env: {}, fetch: failing.fetch }),
      /YGOPRODeck cardinfo：获取失败（HTTP 500），且没有可用的缓存/,
    );

    await loadSource(YGOPRODECK, { cacheDir, env: {}, fetch: stubFetch({ [YGOPRODECK.url]: "fresh" }).fetch });
    const warnings: string[] = [];
    const refreshed = await loadSource(YGOPRODECK, {
      cacheDir,
      env: {},
      fetch: failing.fetch,
      refresh: true,
      onWarning: (message) => warnings.push(message),
    });
    assert.equal(refreshed.body, "fresh");
    assert.equal(refreshed.url, null);
    assert.ok(refreshed.cachedAt);
    assert.match(refreshed.warning ?? "", /重新抓取失败（HTTP 500），改用 .* 的旧缓存/);
    assert.deepEqual(warnings, [refreshed.warning]);
  });
});

test("环境变量指向本地副本时直接使用并写进缓存；覆盖成别的地址时只请求覆盖的地址", async (context) => {
  await withTempDir(context, async (dir) => {
    const cacheDir = join(dir, "cache");
    const localCopy = join(dir, "cardinfo-misc.json");
    await writeFile(localCopy, '{"data":[1]}', "utf8");

    const seeded = await loadSource(YGOPRODECK, { cacheDir, env: { [YGOPRODECK.env]: localCopy }, fetch: offlineFetch });
    assert.equal(seeded.url, localCopy);
    assert.equal(seeded.body, '{"data":[1]}');
    assert.equal(await readFile(join(cacheDir, YGOPRODECK.cacheKey), "utf8"), '{"data":[1]}');
    const meta = JSON.parse(await readFile(join(cacheDir, `${YGOPRODECK.cacheKey}.meta.json`), "utf8"));
    assert.equal(meta.url, localCopy);
    // 之后不带环境变量也能构建
    const again = await loadSource(YGOPRODECK, { cacheDir, env: {}, fetch: offlineFetch });
    assert.equal(again.body, '{"data":[1]}');

    // 显式给出的地址优先于缓存：缓存里是 {"data":[1]}，这里必须真的去请求
    const mirror = "https://mirror.example.test/cardinfo.json";
    const { fetch, calls } = stubFetch({ [mirror]: '{"data":[2]}' });
    const overridden = await loadSource(YGOPRODECK, { cacheDir, env: { [YGOPRODECK.env]: mirror }, fetch });
    assert.equal(overridden.url, mirror);
    assert.equal(overridden.body, '{"data":[2]}');
    assert.deepEqual(
      calls.map((call) => call.url),
      [mirror],
    );
  });
});

test("禁限表：GitHub Pages 失败时改走 GitHub API，API 返回指针时再取带日期的文件", async (context) => {
  await withTempDir(context, async (cacheDir) => {
    const viaApi = stubFetch({ [BANLIST.url]: 503, [BANLIST_API_CURRENT]: VECTOR });
    const direct = await loadSource(BANLIST, { cacheDir, env: {}, fetch: viaApi.fetch });
    assert.equal(direct.body, VECTOR);
    assert.equal(direct.url, BANLIST_API_CURRENT);
    assert.deepEqual(
      viaApi.calls.map((call) => call.url),
      [BANLIST.url, BANLIST_API_CURRENT],
    );
    assert.equal(viaApi.calls[1]?.headers?.Accept, "application/vnd.github.raw+json");

    const dated = `${BANLIST_API_DIR}2026-12-04.vector.json`;
    const viaPointer = stubFetch({ [BANLIST.url]: 503, [BANLIST_API_CURRENT]: "2026-12-04.vector.json\n", [dated]: VECTOR });
    const followed = await loadSource(BANLIST, { cacheDir, env: {}, fetch: viaPointer.fetch, refresh: true });
    assert.equal(followed.body, VECTOR);
    assert.equal(followed.url, dated);
    assert.deepEqual(
      viaPointer.calls.map((call) => call.url),
      [BANLIST.url, BANLIST_API_CURRENT, dated],
    );
  });
});

test("禁限表：备用链也失败时报错同时说明两边的原因；覆盖过地址时不走备用链", async (context) => {
  await withTempDir(context, async (cacheDir) => {
    const allFailing = stubFetch({ [BANLIST.url]: 503, [BANLIST_API_CURRENT]: 403 });
    await assert.rejects(
      loadSource(BANLIST, { cacheDir, env: {}, fetch: allFailing.fetch }),
      /GitHub Pages 失败（HTTP 503），GitHub API 备用地址也失败（HTTP 403）/,
    );

    const other = "https://example.test/banlist.json";
    const overridden = stubFetch({ [other]: 500 });
    await assert.rejects(
      loadSource(BANLIST, { cacheDir, env: { [BANLIST.env]: other }, fetch: overridden.fetch }),
      /yaml-yugi-limit-regulation master-duel：获取 https:\/\/example\.test\/banlist\.json 失败（HTTP 500）/,
    );
    assert.deepEqual(
      overridden.calls.map((call) => call.url),
      [other],
    );
  });
});

test("MasterDuelMeta cards：按 limit/skip 翻页请求，不足一页即止，各页拼回一个数组", async (context) => {
  await withTempDir(context, async (cacheDir) => {
    const MDM = SOURCES.mdmMeta;
    const firstPage = Array.from({ length: 3000 }, (_, i) => ({ index: i }));
    const secondPage = Array.from({ length: 2 }, (_, i) => ({ index: 3000 + i }));
    const first = `${MDM.url}?limit=3000&skip=0`;
    const second = `${MDM.url}?limit=3000&skip=3000`;
    const { fetch, calls } = stubFetch({ [first]: JSON.stringify(firstPage), [second]: JSON.stringify(secondPage) });

    const loaded = await loadSource(MDM, { cacheDir, env: {}, fetch });
    assert.equal(loaded.url, MDM.url);
    assert.deepEqual(JSON.parse(loaded.body), [...firstPage, ...secondPage]);
    assert.deepEqual(
      calls.map((call) => call.url),
      [first, second],
    );
  });
});

test("MasterDuelMeta cards：响应不是数组或不是 JSON 时报错并带页码", async (context) => {
  await withTempDir(context, async (cacheDir) => {
    const MDM = SOURCES.mdmMeta;
    const first = `${MDM.url}?limit=3000&skip=0`;
    await assert.rejects(
      loadSource(MDM, { cacheDir, env: {}, fetch: stubFetch({ [first]: '{"not":"array"}' }).fetch }),
      /第 1 页的响应不是数组/,
    );
    await assert.rejects(
      loadSource(MDM, { cacheDir, env: {}, fetch: stubFetch({ [first]: "oops" }).fetch }),
      /第 1 页不是合法 JSON/,
    );
  });
});
