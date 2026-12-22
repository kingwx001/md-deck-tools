import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeDeckCodeInput } from "./normalize.ts";

test("大小写与首尾空白归一", () => {
  assert.equal(normalizeDeckCodeInput("  7MK9YGN "), "7mk9ygn");
  assert.equal(normalizeDeckCodeInput("7MK9YGN"), "7mk9ygn");
});

test("从本站链接提取 code 参数", () => {
  assert.equal(
    normalizeDeckCodeInput("https://example.com/deck?code=7mk9ygn"),
    "7mk9ygn",
  );
  assert.equal(normalizeDeckCodeInput("code=7mk9ygn"), "7mk9ygn");
  assert.equal(
    normalizeDeckCodeInput("HTTPS://EXAMPLE.COM/DECK?CODE=7MK9YGN"),
    "7mk9ygn",
  );
});

test("从官方库链接提取 deck_code 参数（参数后还有其他参数）", () => {
  assert.equal(
    normalizeDeckCodeInput(
      "https://www.db.yugioh-card.com/yugiohdb/deck_search.action?ope=1&sess=1&wname=MemberDeck&deck_code=7mk9ygn&request_locale=ja",
    ),
    "7mk9ygn",
  );
  // 两者共存时 deck_code 优先（官方码语义更明确）
  assert.equal(
    normalizeDeckCodeInput("?code=aaaaaaaaaaaa&deck_code=7mk9ygn"),
    "7mk9ygn",
  );
});

test("6 位与 12 位码均有效", () => {
  assert.equal(normalizeDeckCodeInput("abc123"), "abc123");
  assert.equal(normalizeDeckCodeInput("abcd12345678"), "abcd12345678");
});

test("无效输入返回 null", () => {
  assert.equal(normalizeDeckCodeInput("青眼"), null);
  assert.equal(normalizeDeckCodeInput("abcd123456789"), null); // 13 位
  assert.equal(normalizeDeckCodeInput("7mk-9ygn"), null); // 含符号
  assert.equal(normalizeDeckCodeInput(""), null);
  assert.equal(normalizeDeckCodeInput("   "), null);
});
