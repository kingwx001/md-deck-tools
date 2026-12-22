import assert from "node:assert/strict";
import { test } from "node:test";
import type { Catalog } from "../catalog/load.ts";
import type { CatalogCard } from "../catalog/types.ts";
import { strings } from "../i18n/strings.zh-CN.ts";
import { deckFromLookup, fetchDeckByCode } from "./api-client.ts";

const successBody = JSON.stringify({
  data: {
    code: "7mk9ygn",
    name: "SR CRAFT TO UR CRAFT",
    main: [18228, 18228],
    extra: [11057],
    side: [],
  },
});

function stubRespond(status: number, body: string, contentType = "application/json"): typeof fetch {
  return async () => new Response(body, { status, headers: { "Content-Type": contentType } });
}

test("200：解析 data 为卡组结果", async () => {
  const result = await fetchDeckByCode("7mk9ygn", stubRespond(200, successBody));
  assert.ok(result.ok);
  if (!result.ok) return;
  assert.equal(result.deck.code, "7mk9ygn");
  assert.equal(result.deck.name, "SR CRAFT TO UR CRAFT");
  assert.deepEqual(result.deck.main, [18228, 18228]);
});

test("四类错误状态码映射 reason", async () => {
  assert.deepEqual(await fetchDeckByCode("bad!", stubRespond(400, '{"error":{"code":"invalid"}}')), {
    ok: false,
    reason: "invalid",
  });
  assert.deepEqual(await fetchDeckByCode("zzzzzzz", stubRespond(404, '{"error":{"code":"not-found"}}')), {
    ok: false,
    reason: "not-found",
  });
  assert.deepEqual(await fetchDeckByCode("7mk9ygn", stubRespond(502, '{"error":{"code":"upstream"}}')), {
    ok: false,
    reason: "upstream",
  });
  assert.deepEqual(
    await fetchDeckByCode("7mk9ygn", stubRespond(429, '{"error":{"code":"rate-limited"}}')),
    { ok: false, reason: "rate-limited" },
  );
});

test("200 但非 JSON 响应 → upstream", async () => {
  const result = await fetchDeckByCode("7mk9ygn", stubRespond(200, "<html>maintenance</html>", "text/html"));
  assert.deepEqual(result, { ok: false, reason: "upstream" });
});

test("200 但 data 结构损坏 → upstream", async () => {
  const result = await fetchDeckByCode("7mk9ygn", stubRespond(200, JSON.stringify({ data: { code: 1 } })));
  assert.deepEqual(result, { ok: false, reason: "upstream" });
});

test("name 允许为 null（官方库未提供卡组名）", async () => {
  const body = JSON.stringify({ data: { code: "7mk9ygn", name: null, main: [], extra: [], side: [] } });
  const result = await fetchDeckByCode("7mk9ygn", stubRespond(200, body));
  assert.ok(result.ok && result.deck.name === null);
});

/** deckFromLookup 用的最小卡片库：两个 cid 各映射到一张本站卡 */
function lookupCatalog(): Catalog {
  const konamiCard = (id: number, konamiId: number): CatalogCard => ({
    id,
    name: `Card ${id}`,
    type: "Effect Monster",
    extra: false,
    konamiId,
    md: { rarity: "SR", nameJa: null, nameZh: null },
  });
  const cards = [konamiCard(8888, 21625), konamiCard(9999, 18228)];
  return {
    cards,
    cardsById: new Map(cards.map((card) => [card.id, card] as const)),
    cardsByKonamiId: new Map(
      cards.flatMap((card) => (card.konamiId === null ? [] : [[card.konamiId, card] as const])),
    ),
    mdCount: cards.length,
    banlist: { source: "master-duel", date: "2026-01-01", limits: {} },
  };
}

test("deckFromLookup：官方库 cid 经卡片库映射为本站卡号", () => {
  const deck = deckFromLookup(
    { name: "Generated Deck", main: [18228, 18228, 21625], extra: [21625], side: [] },
    lookupCatalog(),
  );
  assert.equal(deck.id, "readonly-view");
  assert.equal(deck.name, "Generated Deck");
  assert.deepEqual(deck.main, [9999, 9999, 8888]);
  assert.deepEqual(deck.extra, [8888]);
  assert.deepEqual(deck.side, []);
});

test("deckFromLookup：卡片库里没有的 cid 原样保留（未知卡回退）", () => {
  const deck = deckFromLookup(
    { name: null, main: [18228, 123456], extra: [], side: [21625] },
    lookupCatalog(),
  );
  assert.deepEqual(deck.main, [9999, 123456]);
  assert.deepEqual(deck.side, [8888]);
  assert.equal(deck.name, strings.deck.defaultName);
});
