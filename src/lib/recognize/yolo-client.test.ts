// yolo-client 测试：响应体形检、fetch 桩下的成功/失败映射、请求形状
import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchYoloBoxes, parseYoloResponse } from "./yolo-client.ts";

const validBody = {
  data: {
    width: 719,
    height: 802,
    boxes: [
      { x: 71.7, y: 106, width: 50.3, height: 78, confidence: 0.91 },
      { x: 70.5, y: 581, width: 53.4, height: 77, confidence: 0.88 },
    ],
  },
};

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

test("parseYoloResponse：合法响应原样取出；零检出（空数组）也是合法响应", () => {
  const parsed = parseYoloResponse(validBody);
  assert.ok(parsed !== null);
  assert.equal(parsed.width, 719);
  assert.equal(parsed.height, 802);
  assert.equal(parsed.boxes.length, 2);
  assert.equal(parsed.boxes[1].confidence, 0.88);

  const empty = parseYoloResponse({ data: { width: 10, height: 10, boxes: [] } });
  assert.deepEqual(empty, { width: 10, height: 10, boxes: [] });
});

test("parseYoloResponse：形状不对一律 null（不猜语义）", () => {
  const bad: unknown[] = [
    null,
    "data",
    {},
    { data: null },
    { data: {} },
    { data: { width: 719, height: 802 } },
    { data: { width: "719", height: 802, boxes: [] } },
    { data: { width: 719, height: 802, boxes: "nope" } },
    { data: { width: 719, height: 802, boxes: [null] } },
    { data: { width: 719, height: 802, boxes: [{ x: 1, y: 2, width: 3, height: 4 }] } },
    { data: { width: 719, height: 802, boxes: [{ x: 1, y: 2, width: 3, height: 4, confidence: "0.9" }] } },
    { error: { code: "invalid_image", message: "…" } },
  ];
  for (const value of bad) {
    assert.equal(parseYoloResponse(value), null, `应拒绝 ${JSON.stringify(value)}`);
  }
});

test("fetchYoloBoxes：POST 原始字节到 /api/recognize/yolo，content-type 取自 blob 类型", async () => {
  const calls: { url: string; init: RequestInit | undefined }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    calls.push({ url: String(input), init });
    return jsonResponse(200, validBody);
  };
  const blob = new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" });

  const result = await fetchYoloBoxes(blob, fetchImpl);
  assert.deepEqual(result, { ok: true, ...validBody.data });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "/api/recognize/yolo");
  assert.equal(calls[0].init?.method, "POST");
  assert.equal(calls[0].init?.body, blob, "整个 blob 作为请求体上传");
  assert.equal((calls[0].init?.headers as Record<string, string>)["content-type"], "image/png");

  // blob 没有类型时按 PNG 发
  await fetchYoloBoxes(new Blob([new Uint8Array([1])]), fetchImpl);
  assert.equal((calls[1].init?.headers as Record<string, string>)["content-type"], "image/png");
});

test("fetchYoloBoxes：网络异常 / 非 2xx / 响应体不合法 / 解析抛错 统一 { ok: false }", async () => {
  const blob = new Blob([new Uint8Array([1])], { type: "image/jpeg" });

  const thrown: typeof fetch = async () => {
    throw new TypeError("fetch failed");
  };
  assert.deepEqual(await fetchYoloBoxes(blob, thrown), { ok: false });

  for (const status of [400, 413, 429, 500, 503]) {
    assert.deepEqual(await fetchYoloBoxes(blob, (async () => jsonResponse(status, { error: { code: "x", message: "y" } })) as typeof fetch), { ok: false }, `HTTP ${status}`);
  }

  assert.deepEqual(await fetchYoloBoxes(blob, (async () => jsonResponse(200, { data: { width: 1 } })) as typeof fetch), { ok: false });
  assert.deepEqual(
    await fetchYoloBoxes(
      blob,
      (async () =>
        new Response("<html>not json</html>", { status: 200, headers: { "content-type": "text/html" } })) as unknown as typeof fetch,
    ),
    { ok: false },
  );
});
