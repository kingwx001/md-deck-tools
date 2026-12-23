// POST /api/recognize/yolo 请求编排测试：工厂注入桩服务与限流器，覆盖限流顺序、类型/大小校验、错误透传。
import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "../api/responses.ts";
import { createFixedWindowRateLimiter, type FixedWindowRateLimiter } from "./rate-limit.ts";
import { createYoloRecognizeHandler, type YoloRecognizeDeps } from "./yolo-recognize.ts";
import type { YoloDetectService, YoloDetectSuccess } from "./yolo-detect.ts";

interface Captured {
  serviceBody?: Buffer;
  serviceCalls: number;
}

function makeLimiter(limit: number, windowMs = 60_000, now = () => 1_000_000): FixedWindowRateLimiter {
  return createFixedWindowRateLimiter({ limit, windowMs, now });
}

function makeDeps(options?: {
  detect?: (buffer: Buffer) => Promise<YoloDetectSuccess>;
  limit?: number;
}): { deps: YoloRecognizeDeps; captured: Captured } {
  const captured: Captured = { serviceCalls: 0 };
  const service: YoloDetectService = {
    async detect(buffer: Buffer) {
      captured.serviceCalls += 1;
      captured.serviceBody = buffer;
      if (options?.detect) return options.detect(buffer);
      return { width: 719, height: 802, boxes: [{ x: 71.7, y: 106, width: 50.3, height: 78, confidence: 0.9 }] };
    },
  };
  return {
    deps: {
      service,
      rateLimiter: makeLimiter(options?.limit ?? 3),
    },
    captured,
  };
}

function post(body: BodyInit, headers: Record<string, string> = {}, ip = "1.1.1.1"): Request {
  return new Request("http://localhost/api/recognize/yolo", {
    method: "POST",
    headers: { "content-type": "image/png", "x-forwarded-for": ip, ...headers },
    body,
  });
}

async function errorBody(response: Response): Promise<{ code: string; message: string }> {
  const value = (await response.json()) as { error?: { code: string; message: string } };
  assert.ok(value.error, `应有 error 字段：${JSON.stringify(value)}`);
  return value.error;
}

test("成功：图片字节原样交给服务，返回 { data: { width, height, boxes } }", async () => {
  const { deps, captured } = makeDeps();
  const handler = createYoloRecognizeHandler(deps);
  const body = new Uint8Array([137, 80, 78, 71, 1, 2, 3]).buffer;

  const response = await handler(post(body));
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    data: { width: 719, height: 802, boxes: [{ x: 71.7, y: 106, width: 50.3, height: 78, confidence: 0.9 }] },
  });
  assert.equal(captured.serviceCalls, 1);
  assert.ok(captured.serviceBody instanceof Buffer);
  assert.deepEqual([...captured.serviceBody!], [137, 80, 78, 71, 1, 2, 3], "请求体字节应原样传给服务");
});

test("content-type 非 image/* → 415 invalid_content_type，且不消耗推理", async () => {
  const { deps, captured } = makeDeps();
  const handler = createYoloRecognizeHandler(deps);

  const response = await handler(
    new Request("http://localhost/api/recognize/yolo", { method: "POST", headers: { "content-type": "text/plain" }, body: "x" }),
  );
  assert.equal(response.status, 415);
  assert.equal((await errorBody(response)).code, "invalid_content_type");
  assert.equal(captured.serviceCalls, 0);
});

test("空请求体 → 400 invalid_image；超限 → 413 payload_too_large", async () => {
  const { deps, captured } = makeDeps();
  const handler = createYoloRecognizeHandler(deps);

  const empty = await handler(new Request("http://localhost/api/recognize/yolo", { method: "POST", headers: { "content-type": "image/png" }, body: "" }));
  assert.equal(empty.status, 400);
  assert.equal((await errorBody(empty)).code, "invalid_image");

  const limited = createYoloRecognizeHandler({ ...deps, maxBytes: 4 });
  const tooLarge = await limited(post(new Uint8Array([1, 2, 3, 4, 5]).buffer));
  assert.equal(tooLarge.status, 413);
  assert.equal((await errorBody(tooLarge)).code, "payload_too_large");
  assert.equal(captured.serviceCalls, 0);
});

test("限流：超限返回 429 + retry-after；不同 IP 互不影响", async () => {
  const { deps } = makeDeps({ limit: 2 });
  const handler = createYoloRecognizeHandler(deps);
  const body = new Uint8Array([1]).buffer;

  assert.equal((await handler(post(body))).status, 200);
  assert.equal((await handler(post(body))).status, 200);
  const blocked = await handler(post(body));
  assert.equal(blocked.status, 429);
  assert.equal((await errorBody(blocked)).code, "rate_limited");
  assert.ok(Number(blocked.headers.get("retry-after")) >= 1, "应带 retry-after 头");

  // 另一个 IP 不受影响
  const otherIp = await handler(post(body, {}, "2.2.2.2"));
  assert.equal(otherIp.status, 200);
});

test("服务抛 ApiError 原样透传（model_unavailable → 503）", async () => {
  const { deps } = makeDeps({
    detect: async () => {
      throw new ApiError(503, "model_unavailable", "YOLO 模型未就绪");
    },
  });
  const handler = createYoloRecognizeHandler(deps);

  const response = await handler(post(new Uint8Array([1]).buffer));
  assert.equal(response.status, 503);
  assert.deepEqual(await errorBody(response), { code: "model_unavailable", message: "YOLO 模型未就绪" });
});
