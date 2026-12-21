import assert from "node:assert/strict";
import { test } from "node:test";
import { parseYdke, stringifyYdke } from "./ydke.ts";

const DRAGON = 89631139;

test("解析标准 YDKE 链接：三段带填充", () => {
  const result = parseYdke("ydke://o6lXBQ==!AQAAAA==!AgAAAA==");
  assert.ok(result.ok);
  assert.deepEqual(result.main, [DRAGON]);
  assert.deepEqual(result.extra, [1]);
  assert.deepEqual(result.side, [2]);
});

test("前缀不分大小写，容忍首尾空白", () => {
  for (const text of ["  YDKE://o6lXBQ==!!\n", "\tydke://o6lXBQ==!! "]) {
    const result = parseYdke(text);
    assert.ok(result.ok, text);
    assert.ok(result.ok && result.main[0] === DRAGON);
  }
});

test("URL 安全字母表与无填充：与标准写法结果相同", () => {
  // 向量经 Node Buffer.from([251,255,254,0]).toString("base64") 独立核对：+//+AA==
  // 字母表替换只发生在段里，ydke:// 前缀原样保留
  const body = "/WccAA==!o6lXBQ==!+//+AA==";
  const standard = "ydke://" + body;
  const urlSafe = "ydke://" + body.replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
  const a = parseYdke(standard);
  const b = parseYdke(urlSafe);
  assert.ok(a.ok);
  assert.ok(b.ok);
  assert.deepEqual(b.main, a.main);
  assert.deepEqual(b.extra, a.extra);
  assert.deepEqual(b.side, a.side);
});

test("只有两段：侧卡组为空", () => {
  const result = parseYdke("ydke://o6lXBQ==!AQAAAA==");
  assert.ok(result.ok);
  assert.deepEqual(result.main, [DRAGON]);
  assert.deepEqual(result.extra, [1]);
  assert.deepEqual(result.side, []);
});

test("末尾多出的 ! 也照常解析", () => {
  const result = parseYdke("ydke://o6lXBQ==!AQAAAA==!AgAAAA==!!!");
  assert.ok(result.ok);
  assert.deepEqual(result.side, [2]);
});

test("某段字节长度不是 4 的倍数 → corrupt", () => {
  // 5 字节 [1,2,3,4,5] 的标准 base64
  const result = parseYdke("ydke://AQIDBAU=!AQAAAA==!AgAAAA==");
  assert.equal(result.ok, false);
  assert.ok(!result.ok && result.error.type === "corrupt");
});

test("段里有非法 base64 字符 → corrupt", () => {
  const result = parseYdke("ydke://o6lX@Q==!AQAAAA==!AgAAAA==");
  assert.equal(result.ok, false);
  assert.ok(!result.ok && result.error.type === "corrupt");
});

test("不是 YDKE 链接 → not-ydke", () => {
  for (const text of ["#main\n89631139", "http://example.com", "ydke:o6lXBQ=="]) {
    const result = parseYdke(text);
    assert.equal(result.ok, false, text);
    assert.ok(!result.ok && result.error.type === "not-ydke", text);
  }
});

// 互操作固定样本：来自 Project Ignis 官方 ydke.js（npm 包 ydke，本仓库安装于隔离目录
// /tmp/mdt-ydke-sample 后实跑 parseURL/toURL 核对，与 README.md 的示例一致）。
// EDOPro 导出的链接末尾带一个多余的 !，这里原样保留。
test("互操作：Project Ignis ydke.js 样本链接", () => {
  const result = parseYdke("ydke://o6lXBZyFNAI=!viOnAg==!7ydRAA==!");
  assert.ok(result.ok);
  assert.deepEqual(result.main, [89631139, 36996508]);
  assert.deepEqual(result.extra, [44508094]);
  assert.deepEqual(result.side, [5318639]);
  const generated = stringifyYdke({ main: [89631139, 36996508], extra: [44508094], side: [5318639] });
  assert.equal(generated, "ydke://o6lXBZyFNAI=!viOnAg==!7ydRAA==!", "我们的生成与外部工具逐字节一致");
});

// 同一来源的第二个样本：空侧卡组输出空段（外部 toURL 实跑核对）
test("互操作：空侧卡组样本、标准字母表含 /", () => {
  const generated = stringifyYdke({ main: [46986414, 44095762], extra: [1861629], side: [] });
  assert.equal(generated, "ydke://rvTMAhLZoAI=!/WccAA==!!");
  const result = parseYdke("ydke://rvTMAhLZoAI=!/WccAA==!!");
  assert.ok(result.ok);
  assert.deepEqual(result.main, [46986414, 44095762]);
  assert.deepEqual(result.extra, [1861629]);
  assert.deepEqual(result.side, []);
});

test("已知向量：主卡组单张 89631139 → 第一段 o6lXBQ==", () => {
  const link = stringifyYdke({ main: [DRAGON], extra: [], side: [] });
  // 三个空段分隔 + 规范的末尾 !，与 EDOPro toURL 形态一致
  assert.equal(link, "ydke://o6lXBQ==!!!");
  assert.ok(link.startsWith("ydke://o6lXBQ=="), "第一段为已知向量");
  assert.ok(link.endsWith("!"), "以 ! 结尾");
});

test("导出后重新解析：任意三区内容一致", () => {
  const zones = { main: [DRAGON, DRAGON, 38033121], extra: [63509866, 70902743], side: [4294967295, 1] };
  const parsed = parseYdke(stringifyYdke(zones));
  assert.ok(parsed.ok);
  assert.deepEqual(parsed.main, zones.main);
  assert.deepEqual(parsed.extra, zones.extra);
  assert.deepEqual(parsed.side, zones.side);
});
