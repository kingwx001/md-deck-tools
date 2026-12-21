import assert from "node:assert/strict";
import { test } from "node:test";
import { parseManifest } from "./manifest.ts";

const validManifest = {
  version: "0123456789abcdef",
  generatedAt: "2026-12-21T00:00:00.000Z",
  cardCount: 12_000,
  mdCardCount: 14_000,
  banlist: { source: "master-duel", date: "2026-12-04", entries: 214 },
};

test("parseManifest 接受完整清单，并丢弃未声明的字段", () => {
  const input = { ...validManifest, extra: "ignored", banlist: { ...validManifest.banlist, note: "x" } };
  assert.deepEqual(parseManifest(input), validManifest);
});

test("parseManifest 对缺字段或类型不符的清单返回 null", () => {
  const broken: unknown[] = [
    null,
    "manifest",
    [],
    { ...validManifest, version: "" },
    { ...validManifest, version: 123 },
    { ...validManifest, generatedAt: "yesterday" },
    { ...validManifest, cardCount: -1 },
    { ...validManifest, mdCardCount: "14000" },
    { ...validManifest, banlist: null },
    { ...validManifest, banlist: { ...validManifest.banlist, source: "" } },
    { ...validManifest, banlist: { ...validManifest.banlist, date: "2026/12/04" } },
    { ...validManifest, banlist: { ...validManifest.banlist, entries: 1.5 } },
    { version: validManifest.version },
  ];
  for (const input of broken) {
    assert.equal(parseManifest(input), null, `应当拒绝：${JSON.stringify(input)}`);
  }
});
