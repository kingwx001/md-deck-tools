import assert from "node:assert/strict";
import { test } from "node:test";
import { CATALOG_PATHS } from "./paths.ts";
import { loadCatalog, resetCatalogForTests, type CatalogFailure, type CatalogResult } from "./load.ts";

/** 卡片库样例：一张带简中 + 日文、一张只带日文、一张不在 MD 卡池 */
const CARDS = [
  {
    id: 89631139,
    name: "Blue-Eyes White Dragon",
    type: "Normal Monster",
    extra: false,
    konamiId: 4007,
    md: { rarity: "UR", nameJa: "青眼の白龍", nameZh: "青眼白龙" },
  },
  {
    id: 72892473,
    name: "Traptrix Myrmeleo",
    type: "Effect Monster",
    extra: false,
    konamiId: 11828,
    md: { rarity: "SR", nameJa: "アトリクス・ミルメレオ", nameZh: null },
  },
  {
    id: 51193647,
    name: "Maiden of the Aqua",
    type: "Effect Monster",
    extra: false,
    konamiId: 5849,
    md: null,
  },
];

const BANLIST = { source: "master-duel", date: "2026-12-04", limits: { "72892473": 1, "51193647": 0 } };

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

type Route = { status?: number; body?: string };

/** 按 URL 路径应答的 fetch 桩：默认回样例数据，overrides 里给 status / body 覆盖单个文件 */
function stubFetch(overrides: Record<string, Route> = {}) {
  const routes = new Map<string, Route>(
    Object.entries({ [CATALOG_PATHS.cards]: {}, [CATALOG_PATHS.banlist]: {}, ...overrides }),
  );
  const calls: string[] = [];
  const fetchImpl = (async (input: string | URL | Request) => {
    // 浏览器里请求的是 "/data/cards.json" 这样的站内相对路径，补个 base 统一解析
    const path = new URL(String(input), "https://stub.invalid").pathname;
    calls.push(path);
    const route = routes.get(path);
    assert.ok(route, `桩没有准备 ${path} 的应答`);
    if (route.status !== undefined && route.status !== 200) await delay(2);
    if (route.body !== undefined) return new Response(route.body, { status: route.status ?? 200 });
    if (path === CATALOG_PATHS.cards) return new Response(JSON.stringify(CARDS), { status: 200 });
    return new Response(JSON.stringify(BANLIST), { status: 200 });
  }) as typeof fetch;
  return { fetch: fetchImpl, calls };
}

test("并发调用共享同一次请求，结果带卡号索引与 MD 卡池计数", async () => {
  resetCatalogForTests();
  const stub = stubFetch();
  // 模拟 StrictMode / 多个组件同时要卡片库：三个并发调用
  const [first, second, third] = await Promise.all([
    loadCatalog({ fetch: stub.fetch }),
    loadCatalog({ fetch: stub.fetch }),
    loadCatalog({ fetch: stub.fetch }),
  ]);

  assert.ok(first.ok);
  assert.ok(second.ok);
  // 每个文件只请求了一次，且三个调用拿到同一个对象
  assert.deepEqual([...stub.calls].sort(), [CATALOG_PATHS.banlist, CATALOG_PATHS.cards]);
  assert.equal(second, first);
  assert.equal(third, first);

  const { catalog } = first;
  assert.equal(catalog.cards.length, 3);
  const dragon = catalog.cardsById.get(89631139);
  assert.ok(dragon);
  assert.equal(dragon.md?.nameZh, "青眼白龙");
  assert.equal(catalog.cardsById.get(999999), undefined);
  // konamiId 索引：官方库 cid → 卡片记录；konamiId 为 null 的卡不入索引
  assert.equal(catalog.cardsByKonamiId.get(4007)?.id, 89631139);
  assert.equal(catalog.cardsByKonamiId.get(5849)?.md, null);
  assert.equal(catalog.cardsByKonamiId.get(999999), undefined);
  assert.equal(catalog.mdCount, 2);
  assert.deepEqual(catalog.banlist, BANLIST);
});

test("成功后同一会话不再发请求；reset 之后才会重新加载", async () => {
  resetCatalogForTests();
  const first = stubFetch();
  assert.ok((await loadCatalog({ fetch: first.fetch })).ok);
  assert.equal(first.calls.length, 2);

  // 缓存仍然有效：传进来的 fetch 永远不会被调用
  const idle = stubFetch();
  const again = await loadCatalog({ fetch: idle.fetch });
  assert.ok(again.ok);
  assert.equal(idle.calls.length, 0);
  assert.equal(await loadCatalog(), again);

  resetCatalogForTests();
  const second = stubFetch();
  assert.ok((await loadCatalog({ fetch: second.fetch })).ok);
  assert.equal(second.calls.length, 2);
});

test("加载失败时不缓存：下一次调用会重新请求", async () => {
  resetCatalogForTests();
  const failing = stubFetch({ [CATALOG_PATHS.cards]: { status: 500, body: "boom" } });
  const failed = await loadCatalog({ fetch: failing.fetch });
  assert.deepEqual(failed, {
    ok: false,
    error: `请求 ${CATALOG_PATHS.cards} 失败：HTTP 500`,
  });
  assert.equal(failing.calls.length, 2);

  // 失败的结果没有留在会话里：换个正常的 fetch 重试就能成功
  const retrying = stubFetch();
  const retried = await loadCatalog({ fetch: retrying.fetch });
  assert.ok(retried.ok);
  assert.equal(retrying.calls.length, 2);
  assert.equal(retried.ok && retried.catalog.cards.length, 3);
});

const MALFORMED_CASES: Array<{ name: string; overrides?: Record<string, Route>; error: RegExp }> = [
  { name: "正文不是 JSON", overrides: { [CATALOG_PATHS.cards]: { body: "<html>502</html>" } }, error: new RegExp(`^${CATALOG_PATHS.cards} 的正文解不出 JSON：`) },
  { name: "卡片库不是数组", overrides: { [CATALOG_PATHS.cards]: { body: "null" } }, error: /的内容不是卡片记录数组/ },
  { name: "记录缺字段", overrides: { [CATALOG_PATHS.cards]: { body: JSON.stringify([{ id: 1 }]) } }, error: /第 1 条不对：英文名缺失/ },
  { name: "记录类型不对", overrides: { [CATALOG_PATHS.cards]: { body: JSON.stringify([{ ...CARDS[0], extra: "no" }]) } }, error: /第 1 条不对：extra 不是布尔值/ },
  { name: "卡号重复", overrides: { [CATALOG_PATHS.cards]: { body: JSON.stringify([CARDS[0], CARDS[1], CARDS[0]]) } }, error: /第 3 条的卡号 89631139 重复/ },
  { name: "md 字段类型不对", overrides: { [CATALOG_PATHS.cards]: { body: JSON.stringify([{ ...CARDS[0], md: { rarity: 3, nameJa: null, nameZh: null } }]) } }, error: /第 1 条不对：md\.rarity 不是字符串或 null/ },
  { name: "禁限表限值不对", overrides: { [CATALOG_PATHS.banlist]: { body: JSON.stringify({ ...BANLIST, limits: { "123": 3 } }) } }, error: /限值 3 不是 0 \/ 1 \/ 2/ },
  { name: "禁限表日期不对", overrides: { [CATALOG_PATHS.banlist]: { body: JSON.stringify({ ...BANLIST, date: "20261204" }) } }, error: /生效日期不是 YYYY-MM-DD/ },
  { name: "禁限表键不是卡号", overrides: { [CATALOG_PATHS.banlist]: { body: JSON.stringify({ ...BANLIST, limits: { "青眼白龙": 1 } }) } }, error: /limits 的键 "青眼白龙" 不是卡号/ },
];

for (const { name, overrides, error } of MALFORMED_CASES) {
  test(`正文或结构不对时带位置报错：${name}`, async () => {
    resetCatalogForTests();
    const stub = stubFetch(overrides);
    const result = await loadCatalog({ fetch: stub.fetch });
    const failed = assertFailed(result);
    assert.match(failed.error, error);
  });
}

function assertFailed(result: CatalogResult): CatalogFailure {
  assert.equal(result.ok, false);
  return result as CatalogFailure;
}
