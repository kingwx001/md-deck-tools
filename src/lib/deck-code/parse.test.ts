import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parseDetailPage, parseSearchPage } from "./parse.ts";

const testdataDir = join(import.meta.dirname, "testdata");
const readFixture = (name: string) => readFileSync(join(testdataDir, name), "utf8");

// 实机样例码 7mk9ygn 的真实页面（紧凑化 fixture）
const searchHtml = readFixture("deck-search.html");
const notFoundHtml = readFixture("deck-search-notfound.html");
const detailHtml = readFixture("deck-detail.html");

test("搜索页：提取首条结果的 cgid / dno / 卡组名", () => {
  const parsed = parseSearchPage(searchHtml);
  assert.equal(parsed.kind, "hit");
  if (parsed.kind !== "hit") return;
  assert.equal(parsed.cgid, "a8885eac16c9510a8fcd0c1474d1da04");
  assert.equal(parsed.dno, "4");
  assert.equal(parsed.name, "SR CRAFT TO UR CRAFT");
});

test("搜索页：查无此码标志判定 not-found", () => {
  assert.deepEqual(parseSearchPage(notFoundHtml), { kind: "not-found" });
});

test("搜索页：既无结果行又无查无标志时判定结构不可解析", () => {
  assert.deepEqual(parseSearchPage("<html><body>メンテナンス中</body></html>"), {
    kind: "unparsable",
  });
});

test("详情页：三区张数与实机合计 45/15/0 一致", () => {
  const parsed = parseDetailPage(detailHtml);
  assert.equal(parsed.kind, "ok");
  if (parsed.kind !== "ok") return;
  assert.equal(parsed.main.length, 45);
  assert.equal(parsed.extra.length, 15);
  assert.equal(parsed.side.length, 0);
});

test("详情页：主区首张 cid 与区边界（额外区 id 是 ext）符合实机", () => {
  const parsed = parseDetailPage(detailHtml);
  assert.equal(parsed.kind, "ok");
  if (parsed.kind !== "ok") return;
  assert.equal(parsed.main[0], 18228); // 紅恋の麗傑－ブラダマンテ
  assert.ok(parsed.main.every((id) => Number.isInteger(id) && id > 0));
  assert.ok(parsed.extra.every((id) => Number.isInteger(id) && id > 0));
});

test("详情页：同名卡出现 3 次 → 该 cid 出现 3 次", () => {
  const html = `<html><body>
  <div id="detailtext_main"><input type="hidden" class="cid" value="42"><input type="hidden" class="cid" value="42"><input type="hidden" class="cid" value="42"></div>
  <div id="detailtext_ext"></div>
  <div id="detailtext_side"></div>
  <div id="deck_image"></div>
  </body></html>`;
  const parsed = parseDetailPage(html);
  assert.ok(parsed.kind === "ok");
  if (parsed.kind !== "ok") return;
  assert.deepEqual(parsed.main, [42, 42, 42]);
  assert.deepEqual(parsed.extra, []);
  assert.deepEqual(parsed.side, []);
});

test("详情页：属性间换行空白不影响 cid 提取", () => {
  const html = `<div id="detailtext_main"><input type="hidden" class="cid"
     value="99"></div>
  <div id="detailtext_ext"></div>
  <div id="detailtext_side"></div>`;
  const parsed = parseDetailPage(html);
  assert.ok(parsed.kind === "ok" && parsed.main[0] === 99);
});

test("详情页：分区锚缺失或乱序判定结构不可解析", () => {
  assert.equal(parseDetailPage("<html></html>").kind, "unparsable");
  const swapped = `<div id="detailtext_ext"></div><div id="detailtext_main"></div><div id="detailtext_side"></div>`;
  assert.equal(parseDetailPage(swapped).kind, "unparsable");
});

test("详情页：无 deck_image 边界时侧区取到页尾", () => {
  const html = `<div id="detailtext_main"></div>
  <div id="detailtext_ext"></div>
  <div id="detailtext_side"><input type="hidden" class="cid" value="7"></div>`;
  const parsed = parseDetailPage(html);
  assert.ok(parsed.kind === "ok" && parsed.side.length === 1 && parsed.side[0] === 7);
});
