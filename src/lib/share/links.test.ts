import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeShareLink, encodeShareLink, encodeSharePayload } from "./links.ts";

const DRAGON = 89631139;

function paramsOf(link: string): URLSearchParams {
  return new URLSearchParams(link.split("?")[1]);
}

test("编码后解码：任意带名称的卡组还原一致", () => {
  const zones = { main: [DRAGON, DRAGON, 38033121], extra: [63509866, 70902743], side: [4294967295, 1] };
  const link = encodeShareLink(zones, "竞技龙链");
  assert.ok(link.startsWith("/deck?d="));
  const result = decodeShareLink(paramsOf(link));
  assert.ok(result.ok);
  assert.deepEqual(result.main, zones.main);
  assert.deepEqual(result.extra, zones.extra);
  assert.deepEqual(result.side, zones.side);
  assert.equal(result.name, "竞技龙链");
});

test("字符 URL 安全：含 + / 填充的场景，链接参数不含 +、/、=、空格", () => {
  // 小端字节 [251,255,254,0] 即 0x00FEFEFB = 16711675；标准 base64 为 +//+AA==（含 + / 与填充）
  const PLUS_SLASH_ID = 251 + 255 * 256 + 254 * 65536;
  const zones = { main: [PLUS_SLASH_ID], extra: [1], side: [PLUS_SLASH_ID] };
  const link = encodeShareLink(zones, "蓝眼 白龙");
  const query = link.split("?")[1];
  const rawName = query.split("&n=")[1];
  assert.equal(paramsOf(link).get("d"), "-__-AA!AQAAAA!-__-AA", "确实经过了 + / → - _ 与去填充");
  for (const value of [paramsOf(link).get("d"), rawName]) {
    assert.ok(value !== null && value !== undefined && !/[+=/ ]/.test(value), `参数值含不安全字符: ${value}`);
  }
  assert.ok(rawName.includes("%20"), "名称中的空格用 %20 而不是 +");
  const result = decodeShareLink(paramsOf(link));
  assert.ok(result.ok);
  assert.deepEqual(result.main, zones.main);
  assert.deepEqual(result.side, zones.side);
  assert.equal(result.name, "蓝眼 白龙");
});

test("空区段：侧卡组为空时 payload 以 ! 结尾", () => {
  const payload = encodeSharePayload({ main: [DRAGON], extra: [], side: [] });
  assert.equal(payload, "o6lXBQ!!");
  assert.ok(payload.endsWith("!"));
  const link = encodeShareLink({ main: [DRAGON], extra: [], side: [] }, "测试");
  assert.equal(paramsOf(link).get("d"), "o6lXBQ!!");
});

test("无名称：链接不包含 n 参数", () => {
  const link = encodeShareLink({ main: [DRAGON], extra: [], side: [] }, "");
  assert.equal(link, "/deck?d=o6lXBQ!!");
  assert.ok(!paramsOf(link).has("n"));
  const result = decodeShareLink(paramsOf(link));
  assert.ok(result.ok);
  assert.equal(result.name, "", "缺失 n 时名称为空");
});

test("解析内嵌链接：还原三个区域与名称", () => {
  const link = "/deck?d=o6lXBQ!!&n=%E9%BE%99";
  const result = decodeShareLink(paramsOf(link));
  assert.ok(result.ok);
  assert.deepEqual(result.main, [DRAGON]);
  assert.deepEqual(result.extra, []);
  assert.deepEqual(result.side, []);
  assert.equal(result.name, "龙");
});

test("解析内嵌链接：容忍标准 base64 字母表与填充", () => {
  // 标准写法（带 = 填充、含 /）也应被接受；URLSearchParams 会把第一个 = 之后的内容当值
  const params = new URLSearchParams();
  params.set("d", "o6lXBQ==!/WccAA==!+//+AA==");
  params.set("n", "标准样本");
  const result = decodeShareLink(params);
  assert.ok(result.ok);
  assert.deepEqual(result.main, [DRAGON]);
  assert.deepEqual(result.extra, [1861629]);
  assert.deepEqual(result.side, [251 + 255 * 256 + 254 * 65536]);
  assert.equal(result.name, "标准样本");
});

test("解析内嵌链接：接受末尾多出的 ! 与完整的 ydke:// 链接", () => {
  const extraBang = new URLSearchParams();
  extraBang.set("d", "o6lXBQ!!!");
  const withExtra = decodeShareLink(extraBang);
  assert.ok(withExtra.ok);
  assert.ok(withExtra.ok && withExtra.main[0] === DRAGON);

  const fullYdke = new URLSearchParams();
  fullYdke.set("d", "ydke://o6lXBZyFNAI=!viOnAg==!7ydRAA==!");
  fullYdke.set("n", "EDOPro");
  const result = decodeShareLink(fullYdke);
  assert.ok(result.ok);
  assert.deepEqual(result.main, [89631139, 36996508]);
  assert.deepEqual(result.extra, [44508094]);
  assert.deepEqual(result.side, [5318639]);
  assert.equal(result.name, "EDOPro");
});

test("参数缺失：没有 d 参数 → 链接无效", () => {
  const result = decodeShareLink(new URLSearchParams("n=%E9%BE%99"));
  assert.equal(result.ok, false);
  assert.ok(!result.ok && result.error.type === "invalid-link");
});

test("内容损坏：段字节数不是 4 的倍数或非法字符 → 链接无效", () => {
  // [251,255,190] 只有 3 字节：URL 安全形 -_--、标准形 +/++
  for (const d of ["-_--!AQAAAA!AgAAAA", "+/++!AQAAAA==!AgAAAA==", "AQIDBAU=!AQAAAA==!AgAAAA==", "o6lX@Q==!AQAAAA==!AgAAAA==", ""]) {
    const params = new URLSearchParams();
    params.set("d", d);
    const result = decodeShareLink(params);
    assert.equal(result.ok, false, `应拒绝: ${d}`);
    assert.ok(!result.ok && result.error.type === "invalid-link", d);
  }
});
