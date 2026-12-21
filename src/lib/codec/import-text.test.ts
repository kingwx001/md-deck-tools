import assert from "node:assert/strict";
import { test } from "node:test";
import { strings } from "../i18n/strings.zh-CN.ts";
import { detectDeckTextFormat, deckNameFromFileName, parseDeckImport, ydkFileName } from "./import-text.ts";

const DRAGON = 89631139;

test("格式识别：ydke:// 开头（忽略大小写与首尾空白）识别为 YDKE", () => {
  assert.equal(detectDeckTextFormat("ydke://o6lXBQ==!!!"), "ydke");
  assert.equal(detectDeckTextFormat("  YDKE://o6lXBQ==!!!\n"), "ydke");
});

test("格式识别：含独立一行 #main 识别为 YDK", () => {
  assert.equal(detectDeckTextFormat("#main\n89631139\n#extra\n!side\n"), "ydk");
  assert.equal(detectDeckTextFormat("# 注释\n  #main  \n89631139\n"), "ydk");
  assert.equal(detectDeckTextFormat("#mainline\n89631139\n"), "unknown", "不是独立的 #main 行");
});

test("格式识别：空串与普通文本 → unknown，导入时报「无法识别」", () => {
  for (const text of ["", "   ", "89631139\n", "hello"]) {
    const result = parseDeckImport(text);
    assert.equal(result.ok, false, text);
    assert.ok(!result.ok && result.message === strings.codec.unrecognized, text);
  }
});

test("导入 YDK：解析三区内容并保留未知卡号", () => {
  const result = parseDeckImport("#main\n89631139\n12345678\n#extra\n44508094\n!side\n5318639\n");
  assert.ok(result.ok);
  assert.deepEqual(result.main, [DRAGON, 12345678], "卡片库外的卡号原样保留");
  assert.deepEqual(result.extra, [44508094]);
  assert.deepEqual(result.side, [5318639]);
});

test("导入 YDKE：解析成功；段损坏时提示 YDKE 数据损坏", () => {
  const ok = parseDeckImport("ydke://o6lXBQ==!!!");
  assert.ok(ok.ok);
  assert.ok(ok.ok && ok.main[0] === DRAGON && ok.extra.length === 0 && ok.side.length === 0);

  const bad = parseDeckImport("ydke://o6lX@Q==!!!");
  assert.equal(bad.ok, false);
  assert.ok(!bad.ok && bad.message === strings.codec.ydkeCorrupt);
});

test("导入失败：无 #main 的裸卡号按无法识别处理；区段内非法行带行号", () => {
  const noHeader = parseDeckImport("89631139\n");
  assert.ok(!noHeader.ok);
  assert.ok(!noHeader.ok && noHeader.message === strings.codec.unrecognized);

  const badLine = parseDeckImport("#main\n89631139\nabc\n");
  assert.ok(!badLine.ok);
  assert.ok(!badLine.ok && badLine.message.includes(strings.codec.ydkInvalidLine(3, "abc")));
});

test("文件名：文件导入去掉最后一个扩展名作为卡组名", () => {
  assert.equal(deckNameFromFileName("青眼.ydk"), "青眼");
  assert.equal(deckNameFromFileName("my.deck.ydk"), "my.deck");
  assert.equal(deckNameFromFileName(" 竞技龙.YDK "), "竞技龙");
  assert.equal(deckNameFromFileName("无扩展名"), "无扩展名");
  assert.equal(deckNameFromFileName(".ydk"), strings.deck.defaultName, "去完扩展名为空时回退默认名");
});

test("文件名：导出文件名清理非法字符并补 .ydk", () => {
  assert.equal(ydkFileName("青眼"), "青眼.ydk");
  assert.equal(ydkFileName("my/deck:龙?"), "my_deck_龙_.ydk");
  assert.equal(ydkFileName("   "), `${strings.deck.defaultName}.ydk`);
});
