import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { parseDetailPage, parseSearchPage } from "./parse.ts";

const testdataDir = join(import.meta.dirname, "testdata");
const readFixture = (name: string) => readFileSync(join(testdataDir, name), "utf8");

// 实机样例码 7mk9ygn 的真实页面（紧凑化 fixture，逐副本行模板）
const searchHtml = readFixture("deck-search.html");
const notFoundHtml = readFixture("deck-search-notfound.html");
const detailHtml = readFixture("deck-detail.html");
// 实机样例码 09tquak 的真实页面（折叠行模板：唯一卡一行，张数在行尾 cards_num_set）
const duplicatesHtml = readFixture("deck-detail-duplicates.html");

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

// 09tquak 实机展开序列：页头合计 40/15/0，由 32 行折叠行按 cards_num_set 展开而来
// （cid 17416 ×3；9279 / 17415 / 20196 / 17813 / 7445 / 22089 各 ×2，其余 ×1）
const MAIN_EXPANDED = [
  8092, 9279, 9279, 21630, 9455, 17416, 17416, 17416, 21624, 9244, 17415, 17415, 17417, 17603, 17604,
  20490, 11002, 20196, 20196, 22951, 18153, 22086, 22532, 15850, 22976, 6901, 17811, 20240, 21626,
  22993, 17813, 17813, 7445, 7445, 17812, 22089, 22089, 17473, 17475, 17474,
];
const EXTRA_EXPANDED = [11207, 11257, 17444, 20214, 20427, 12870, 17794, 21625, 22144, 11005, 20225, 14856, 14944, 19932, 20226];

test("详情页（折叠行模板）：cards_num_set 展开为张数，三区合计 40/15/0 与页头一致", () => {
  const parsed = parseDetailPage(duplicatesHtml);
  assert.equal(parsed.kind, "ok");
  if (parsed.kind !== "ok") return;
  assert.equal(parsed.main.length, 40);
  assert.equal(parsed.extra.length, 15);
  assert.equal(parsed.side.length, 0);
});

test("详情页（折叠行模板）：三区展开序列与实机逐行一致（×3 与 ×2 均正确还原）", () => {
  const parsed = parseDetailPage(duplicatesHtml);
  assert.ok(parsed.kind === "ok");
  if (parsed.kind !== "ok") return;
  assert.deepEqual(parsed.main, MAIN_EXPANDED);
  assert.deepEqual(parsed.extra, EXTRA_EXPANDED);
  assert.deepEqual(parsed.side, []);
});

test("详情页（折叠行模板）：行内缺 cards_num_set 时该行按 1 张计", () => {
  const html = `<html><body>
  <div id="detailtext_main">
    <div class="t_row c_normal">
      <input type="hidden" class="cid" value="42">
      <div class="cards_num_set"><span>3</span></div>
    </div>
    <div class="t_row c_normal">
      <input type="hidden" class="cid" value="43">
    </div>
  </div>
  <div id="detailtext_ext"></div>
  <div id="detailtext_side"></div>
  <div id="deck_image"></div>
  </body></html>`;
  const parsed = parseDetailPage(html);
  assert.ok(parsed.kind === "ok");
  if (parsed.kind !== "ok") return;
  assert.deepEqual(parsed.main, [42, 42, 42, 43]);
});
