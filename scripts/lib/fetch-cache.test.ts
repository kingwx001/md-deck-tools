import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { cachedFetch, cachedFetchBytes, defaultCacheKey, dropCached, fetchText, readCached, seedCache } from "./fetch-cache.ts";

const URL_UNDER_TEST = "https://example.test/data/cards.json";

type FetchCall = { url: string; headers: Record<string, string> | undefined };

/** 可编排的 fetch 桩：按调用顺序弹出预设的结果，用完后重复最后一个 */
function stubFetch(script: Array<{ status: number; body: string } | Error>) {
  const calls: FetchCall[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), headers: init?.headers as Record<string, string> | undefined });
    const next = script[Math.min(calls.length - 1, script.length - 1)];
    if (next instanceof Error) throw next;
    return new Response(next.body, { status: next.status });
  }) as typeof fetch;
  return { fetch: fetchImpl, calls };
}

async function withCacheDir(context: TestContext, run: (cacheDir: string) => Promise<void>) {
  const cacheDir = await mkdtemp(join(tmpdir(), "mdt-fetch-cache-"));
  try {
    await run(cacheDir);
  } finally {
    await rm(cacheDir, { recursive: true, force: true });
  }
}

test("200 响应写入缓存，之后再取不再发请求", async (context) => {
  await withCacheDir(context, async (cacheDir) => {
    const { fetch, calls } = stubFetch([{ status: 200, body: '{"hello":"world"}' }]);
    const base = { cacheDir, cacheKey: "cards.json", fetch };

    const first = await cachedFetch(URL_UNDER_TEST, base);
    assert.equal(first.ok, true);
    assert.ok(first.ok);
    assert.equal(first.fromCache, false);
    assert.equal(first.status, 200);
    assert.equal(first.body, '{"hello":"world"}');
    assert.equal(await readFile(join(cacheDir, "cards.json"), "utf8"), '{"hello":"world"}');
    const meta = JSON.parse(await readFile(join(cacheDir, "cards.json.meta.json"), "utf8"));
    assert.equal(meta.url, URL_UNDER_TEST);
    assert.equal(meta.status, 200);
    assert.ok(Number.isFinite(Date.parse(meta.fetchedAt)));
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, URL_UNDER_TEST);

    // 第二次让 fetch 直接抛错：如果还去发请求就会失败，成功说明走了缓存
    const second = await cachedFetch(URL_UNDER_TEST, {
      ...base,
      fetch: async () => {
        throw new Error("不应发起请求");
      },
    });
    assert.ok(second.ok);
    assert.equal(second.fromCache, true);
    assert.equal(second.body, '{"hello":"world"}');
    assert.equal(second.warning, null);
    assert.equal(second.cachedAt, meta.fetchedAt);
  });
});

test("500 响应回退到旧缓存并给出告警", async (context) => {
  await withCacheDir(context, async (cacheDir) => {
    const { fetch, calls } = stubFetch([
      { status: 200, body: "fresh" },
      { status: 500, body: "boom" },
    ]);
    const warnings: string[] = [];
    const options = { cacheDir, cacheKey: "cards.json", fetch, onWarning: (message: string) => warnings.push(message) };

    assert.ok((await cachedFetch(URL_UNDER_TEST, options)).ok);
    const result = await cachedFetch(URL_UNDER_TEST, { ...options, refresh: true });

    assert.ok(result.ok);
    assert.equal(result.fromCache, true);
    assert.equal(result.body, "fresh");
    assert.match(result.warning ?? "", /HTTP 500/);
    assert.match(result.warning ?? "", /cards\.json/);
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0], result.warning);
    assert.equal(await readFile(join(cacheDir, "cards.json"), "utf8"), "fresh");
    assert.equal(calls.length, 2);
  });
});

test("没有缓存时 500 响应返回失败", async (context) => {
  await withCacheDir(context, async (cacheDir) => {
    const { fetch, calls } = stubFetch([{ status: 500, body: "boom" }]);
    const result = await cachedFetch(URL_UNDER_TEST, { cacheDir, cacheKey: "cards.json", fetch });

    assert.deepEqual(result, { ok: false, error: `抓取 ${URL_UNDER_TEST} 失败（HTTP 500），且没有可用的缓存`, status: 500 });
    assert.equal(calls.length, 1);
  });
});

test("网络异常回退到旧缓存，重试后成功则覆盖缓存", async (context) => {
  await withCacheDir(context, async (cacheDir) => {
    const warnings: string[] = [];
    const base = { cacheDir, cacheKey: "cards.json", onWarning: (message: string) => warnings.push(message) };

    // 先用一份手工放进去、没有 .meta.json 的缓存（模拟人工播种）
    await writeFile(join(cacheDir, "cards.json"), "seeded");

    const offline = stubFetch([new Error("getaddrinfo ENOTFOUND example.test")]);
    const fallen = await cachedFetch(URL_UNDER_TEST, { ...base, fetch: offline.fetch, refresh: true });
    assert.ok(fallen.ok);
    assert.equal(fallen.body, "seeded");
    assert.match(fallen.warning ?? "", /ENOTFOUND/);
    assert.ok(Number.isFinite(Date.parse(fallen.cachedAt ?? "")));
    assert.equal(warnings.length, 1);

    const flaky = stubFetch([new Error("socket hang up"), { status: 502, body: "" }, { status: 200, body: "recovered" }]);
    const recovered = await cachedFetch(URL_UNDER_TEST, {
      ...base,
      fetch: flaky.fetch,
      refresh: true,
      retries: 2,
    });
    assert.ok(recovered.ok);
    assert.equal(recovered.fromCache, false);
    assert.equal(recovered.body, "recovered");
    assert.equal(recovered.warning, null);
    assert.equal(flaky.calls.length, 3);
    assert.equal(await readFile(join(cacheDir, "cards.json"), "utf8"), "recovered");
    assert.equal(warnings.length, 1);
  });
});

test("--refresh 会重新请求并覆盖缓存；请求头会带给数据源", async (context) => {
  await withCacheDir(context, async (cacheDir) => {
    const { fetch, calls } = stubFetch([
      { status: 200, body: "v1" },
      { status: 200, body: "v2" },
    ]);
    const base = { cacheDir, cacheKey: "cards.json", fetch, headers: { Accept: "application/json" } };

    const first = await cachedFetch(URL_UNDER_TEST, base);
    assert.ok(first.ok);
    assert.equal(first.body, "v1");
    const cached = await cachedFetch(URL_UNDER_TEST, base);
    assert.ok(cached.ok);
    assert.equal(cached.fromCache, true);
    assert.equal(cached.body, "v1");
    assert.equal(calls.length, 1);

    const refreshed = await cachedFetch(URL_UNDER_TEST, { ...base, refresh: true });
    assert.ok(refreshed.ok);
    assert.equal(refreshed.body, "v2");
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[1].headers, { Accept: "application/json" });
  });
});

test("默认缓存文件名由 URL 决定：同一地址稳定，不同地址不同", () => {
  const key = defaultCacheKey(URL_UNDER_TEST);
  assert.match(key, /^[0-9a-f]{24}\.json$/);
  assert.equal(key, defaultCacheKey(URL_UNDER_TEST));
  assert.notEqual(key, defaultCacheKey("https://example.test/data/cards.json?misc=yes"));
  assert.equal(defaultCacheKey("https://example.test/no-extension"), defaultCacheKey("https://example.test/no-extension"));
  assert.doesNotMatch(defaultCacheKey("https://example.test/no-extension"), /\.$/);
});

test("缓存文件名只允许安全字符", async (context) => {
  await withCacheDir(context, async (cacheDir) => {
    const { fetch, calls } = stubFetch([{ status: 200, body: "" }]);
    const result = await cachedFetch(URL_UNDER_TEST, { cacheDir, cacheKey: "../escape", fetch });
    assert.deepEqual(result, { ok: false, error: "非法的缓存文件名：../escape", status: null });
    assert.equal(calls.length, 0);
  });
});

test("seedCache 放入的内容能被 readCached 读到、被 cachedFetch 命中；fetchText 只请求网络", async (context) => {
  await withCacheDir(context, async (cacheDir) => {
    const location = { cacheDir, cacheKey: "cards.json" };
    assert.equal(await readCached(URL_UNDER_TEST, location), null);

    const filePath = await seedCache(URL_UNDER_TEST, "seeded", { ...location, fetchedFrom: "file:///tmp/local.json" });
    assert.equal(filePath, join(cacheDir, "cards.json"));
    const meta = JSON.parse(await readFile(join(cacheDir, "cards.json.meta.json"), "utf8"));
    assert.equal(meta.url, "file:///tmp/local.json");
    assert.equal(meta.status, 200);

    const cached = await readCached(URL_UNDER_TEST, location);
    assert.ok(cached);
    assert.equal(cached.body, "seeded");
    assert.equal(cached.filePath, filePath);
    const hit = await cachedFetch(URL_UNDER_TEST, { ...location, fetch: offlineFetch() });
    assert.ok(hit.ok);
    assert.equal(hit.fromCache, true);
    assert.equal(hit.body, "seeded");
    assert.equal(hit.cachedAt, meta.fetchedAt);

    const { fetch, calls } = stubFetch([{ status: 200, body: "net" }, { status: 502, body: "" }]);
    const ok = await fetchText("https://example.test/a", { fetch, headers: { Accept: "text/plain" }, retries: 1 });
    assert.ok(ok.ok);
    assert.equal(ok.status, 200);
    assert.equal(ok.body, "net");
    assert.deepEqual(calls, [{ url: "https://example.test/a", headers: { Accept: "text/plain" } }]);
    const failed = await fetchText("https://example.test/b", { fetch });
    assert.deepEqual(failed, { ok: false, error: "HTTP 502", status: 502 });
    // 纯网络请求不写缓存：目录里仍然只有 seedCache 放进去的两个文件
    assert.deepEqual((await readdir(cacheDir)).sort(), ["cards.json", "cards.json.meta.json"]);
    await assert.rejects(seedCache(URL_UNDER_TEST, "x", { cacheDir, cacheKey: "../escape" }), /非法的缓存文件名/);
  });
});

test("cachedFetchBytes 原样保存二进制正文（含非法 UTF-8 字节），失败时带出状态码", async (context) => {
  await withCacheDir(context, async (cacheDir) => {
    // 0..255 里夹着非法的 UTF-8 序列，按文本解码会被改写
    const bytes = Uint8Array.from({ length: 1024 }, (_, index) => (index * 7 + 3) % 256);
    const serving = (async () => new Response(bytes, { status: 200 })) as typeof fetch;
    const options = { cacheDir, cacheKey: "image.jpg" };

    const first = await cachedFetchBytes("https://example.test/image.jpg", { ...options, fetch: serving });
    assert.ok(first.ok);
    assert.equal(first.fromCache, false);
    assert.deepEqual([...first.body], [...bytes]);
    assert.deepEqual([...(await readFile(join(cacheDir, "image.jpg")))], [...bytes]);

    const second = await cachedFetchBytes("https://example.test/image.jpg", { ...options, fetch: offlineFetch() });
    assert.ok(second.ok);
    assert.equal(second.fromCache, true);
    assert.deepEqual([...second.body], [...bytes]);

    const missing = await cachedFetchBytes("https://example.test/missing.jpg", {
      ...options,
      cacheKey: "missing.jpg",
      fetch: (async () => new Response("nope", { status: 404 })) as typeof fetch,
    });
    assert.equal(missing.ok, false);
    assert.ok(!missing.ok);
    assert.equal(missing.status, 404);
    assert.match(missing.error, /HTTP 404/);
  });
});

test("dropCached 删掉正文与 .meta.json，之后重新请求；没有缓存时也不报错", async (context) => {
  await withCacheDir(context, async (cacheDir) => {
    await dropCached(URL_UNDER_TEST, { cacheDir, cacheKey: "image.jpg" });

    const { fetch, calls } = stubFetch([{ status: 200, body: "corrupt" }, { status: 200, body: "fixed" }]);
    const options = { cacheDir, cacheKey: "image.jpg", fetch };
    assert.ok((await cachedFetch(URL_UNDER_TEST, options)).ok);
    assert.deepEqual((await readdir(cacheDir)).sort(), ["image.jpg", "image.jpg.meta.json"]);

    await dropCached(URL_UNDER_TEST, options);
    assert.deepEqual(await readdir(cacheDir), []);
    assert.equal(await readCached(URL_UNDER_TEST, options), null);

    const again = await cachedFetch(URL_UNDER_TEST, options);
    assert.ok(again.ok);
    assert.equal(again.body, "fixed");
    assert.equal(again.fromCache, false);
    assert.equal(calls.length, 2);
    await assert.rejects(dropCached(URL_UNDER_TEST, { cacheDir, cacheKey: "../escape" }), /非法的缓存文件名/);
  });
});

test("404 这类明确失败不重试；429、5xx 与网络错误才重试", async (context) => {
  await withCacheDir(context, async (cacheDir) => {
    const options = { cacheDir, retries: 3, retryDelayMs: 1 };

    const missing = stubFetch([{ status: 404, body: "nope" }]);
    const notFound = await cachedFetchBytes("https://example.test/image.jpg", { ...options, cacheKey: "missing.jpg", fetch: missing.fetch });
    assert.equal(notFound.ok, false);
    assert.equal(missing.calls.length, 1);
    const forbidden = stubFetch([{ status: 403, body: "nope" }]);
    assert.equal((await cachedFetchBytes("https://example.test/image.jpg", { ...options, cacheKey: "forbidden.jpg", fetch: forbidden.fetch })).ok, false);
    assert.equal(forbidden.calls.length, 1);

    // 被限流两次后成功；5xx 一次后成功（各用各的缓存文件，后一个不会命中前一个写入的缓存）
    const limited = stubFetch([{ status: 429, body: "" }, { status: 429, body: "" }, { status: 200, body: "late" }]);
    const recovered = await cachedFetchBytes("https://example.test/image.jpg", { ...options, cacheKey: "limited.jpg", fetch: limited.fetch });
    assert.ok(recovered.ok);
    assert.equal(limited.calls.length, 3);
    const flaky = stubFetch([{ status: 503, body: "" }, { status: 200, body: "late" }]);
    assert.ok((await cachedFetchBytes("https://example.test/image.jpg", { ...options, cacheKey: "flaky.jpg", fetch: flaky.fetch })).ok);
    assert.equal(flaky.calls.length, 2);
  });
});

function offlineFetch(): typeof fetch {
  return (async () => {
    throw new Error("不应发起请求");
  }) as typeof fetch;
}
