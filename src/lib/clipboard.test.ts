import assert from "node:assert/strict";
import { test } from "node:test";
import { copyTextToClipboard } from "./clipboard.ts";

test("剪贴板可用：写入成功返回 true", async () => {
  let written = "";
  const ok = await copyTextToClipboard("ydke://o6lXBQ==!!!", {
    writeText: async (text) => {
      written = text;
    },
  });
  assert.equal(ok, true);
  assert.equal(written, "ydke://o6lXBQ==!!!");
});

test("剪贴板写入被拒绝：返回 false，不抛异常", async () => {
  const ok = await copyTextToClipboard("text", {
    writeText: async () => {
      throw new Error("NotAllowedError");
    },
  });
  assert.equal(ok, false);
});

test("剪贴板不存在或没有 writeText：返回 false", async () => {
  assert.equal(await copyTextToClipboard("text", undefined), false, "Node 环境没有 navigator.clipboard");
  // 模拟只读/残缺对象
  const incomplete = {} as Parameters<typeof copyTextToClipboard>[1];
  assert.equal(await copyTextToClipboard("text", incomplete), false);
});
