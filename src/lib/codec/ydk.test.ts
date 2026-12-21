import assert from "node:assert/strict";
import { test } from "node:test";
import { parseYdk, stringifyYdk } from "./ydk.ts";

const DRAGON = 89631139;

test("解析完整 YDK：三区段、顺序与重复计入", () => {
  const text = [
    "#main",
    String(DRAGON),
    String(DRAGON), // 重复出现，按两次计入
    "38033121",
    "#extra",
    "63509866",
    "!side",
    "1",
    "2",
  ].join("\n");
  const result = parseYdk(text);
  assert.ok(result.ok);
  assert.deepEqual(result.main, [DRAGON, DRAGON, 38033121]);
  assert.deepEqual(result.extra, [63509866]);
  assert.deepEqual(result.side, [1, 2]);
});

test("容忍 BOM、CRLF、注释与空行：结果与干净输入一致", () => {
  const clean = ["#main", String(DRAGON), "#extra", "!side"].join("\n");
  const messy = "\uFEFF#created by someone\r\n\r\n#main\r\n   " + String(DRAGON) + "  \r\n" + "#another comment\r\n" + "\r\n#extra\r\n\r\n!side\r\n";
  const cleanResult = parseYdk(clean);
  const messyResult = parseYdk(messy);
  assert.ok(cleanResult.ok);
  assert.ok(messyResult.ok);
  assert.deepEqual(messyResult.main, cleanResult.main);
  assert.deepEqual(messyResult.extra, cleanResult.extra);
  assert.deepEqual(messyResult.side, cleanResult.side);
});

test("缺少区段：只有 #main 时额外与侧卡组为空", () => {
  const result = parseYdk("#main\n" + String(DRAGON) + "\n");
  assert.ok(result.ok);
  assert.deepEqual(result.main, [DRAGON]);
  assert.deepEqual(result.extra, []);
  assert.deepEqual(result.side, []);
});

test("没有任何区段头 → 解析失败（no-section-header）", () => {
  const result = parseYdk(String(DRAGON) + "\n123\n");
  assert.equal(result.ok, false);
  assert.ok(!result.ok && result.error.type === "no-section-header");
  assert.ok(!result.ok && result.error.lineNumber === 1, "区段外的卡号行带行号");
  const noContent = parseYdk("#created by x\n");
  assert.equal(noContent.ok, false);
  assert.ok(!noContent.ok && noContent.error.type === "no-section-header");
});

test("区段中出现非卡号行 → 解析失败并带行号", () => {
  const result = parseYdk(["#main", String(DRAGON), "blue-eyes", "!side"].join("\n"));
  assert.equal(result.ok, false);
  assert.ok(!result.ok && result.error.type === "invalid-line");
  if (result.ok || result.error.type !== "invalid-line") return;
  assert.equal(result.error.lineNumber, 3);
  assert.equal(result.error.content, "blue-eyes");
});

test("生成：三区段固定顺序、LF、以换行结尾", () => {
  const text = stringifyYdk({ main: [DRAGON, DRAGON], extra: [63509866], side: [1] });
  assert.equal(text, "#main\n89631139\n89631139\n#extra\n63509866\n!side\n1\n");
});

test("空区段保留区段头：空卡组导出只有三行区段头", () => {
  const text = stringifyYdk({ main: [], extra: [], side: [] });
  assert.equal(text, "#main\n#extra\n!side\n");
  const sideEmpty = stringifyYdk({ main: [DRAGON], extra: [], side: [] });
  assert.ok(sideEmpty.includes("!side"), "空侧卡组仍保留 !side 头");
  assert.ok(sideEmpty.endsWith("!side\n"), "!side 后没有卡号");
});

test("导出再解析的往返：任意三区内容一致", () => {
  const zones = {
    main: [DRAGON, DRAGON, 38033121],
    extra: [63509866, 70902743],
    side: [4294967295, 1],
  };
  const parsed = parseYdk(stringifyYdk(zones));
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.main, zones.main);
  assert.deepEqual(parsed.extra, zones.extra);
  assert.deepEqual(parsed.side, zones.side);
});
