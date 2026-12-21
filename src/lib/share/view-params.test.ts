import assert from "node:assert/strict";
import { test } from "node:test";
import { encodeShareLink } from "./links.ts";
import { resolveDeckView } from "./view-params.ts";

test("参数优先级：s > d > code", () => {
  const embedded = new URL(encodeShareLink({ main: [89631139], extra: [], side: [] }, "内嵌"), "http://localhost");
  const both = new URLSearchParams(embedded.searchParams);
  both.set("s", "abcdefghjkmn");
  both.set("code", "7mk9ygn");
  assert.deepEqual(resolveDeckView(both), { kind: "remote", id: "abcdefghjkmn" });

  const dAndCode = new URLSearchParams(embedded.searchParams);
  dAndCode.set("code", "7mk9ygn");
  assert.deepEqual(resolveDeckView(dAndCode), {
    kind: "embedded",
    main: [89631139],
    extra: [],
    side: [],
    name: "内嵌",
  });
});

test("只有 code 时进入官方卡组码占位", () => {
  assert.deepEqual(resolveDeckView(new URLSearchParams("code=7mk9ygn")), { kind: "code", code: "7mk9ygn" });
});

test("无参数、d 损坏、或仅空白 s 且无其他参数时返回 invalid", () => {
  assert.deepEqual(resolveDeckView(new URLSearchParams("")), { kind: "invalid" });
  assert.deepEqual(resolveDeckView(new URLSearchParams("d=bad!segment")), { kind: "invalid" });
  assert.deepEqual(resolveDeckView(new URLSearchParams("s=%20%20")), { kind: "invalid" });
  // s 存在时优先按 s 处理，即使 d 损坏也不回退
  assert.deepEqual(resolveDeckView(new URLSearchParams("s=abcdefghjkmn&d=bad!segment")), {
    kind: "remote",
    id: "abcdefghjkmn",
  });
});
