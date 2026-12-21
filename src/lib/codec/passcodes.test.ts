import assert from "node:assert/strict";
import { test } from "node:test";
import { bytesToU32s, decodeBase64Lenient, encodeBase64, u32sToBytes } from "./passcodes.ts";

const DRAGON = 89631139; // 0x0557A9A3

test("[89631139] 的小端字节是 a3 a9 57 05", () => {
  assert.deepEqual([...u32sToBytes([DRAGON])], [0xa3, 0xa9, 0x57, 0x05]);
});

test("[89631139] 编码为 o6lXBQ==", () => {
  assert.equal(encodeBase64(u32sToBytes([DRAGON])), "o6lXBQ==");
});

test("o6lXBQ== 与 o6lXBQ（无填充）解码都得到 [89631139]", () => {
  for (const text of ["o6lXBQ==", "o6lXBQ"]) {
    const bytes = decodeBase64Lenient(text);
    assert.ok(bytes !== null, text);
    assert.deepEqual([...bytes], [0xa3, 0xa9, 0x57, 0x05]);
    assert.deepEqual(bytesToU32s(bytes), [DRAGON]);
  }
});

test("URL 安全字母表（- _）与标准字母表（+ /）解码等价", () => {
  // 向量经 Node Buffer.from([...]).toString("base64") 独立核对：标准写法 +/++，URL 安全 -_--
  assert.equal(encodeBase64(new Uint8Array([0xfb, 0xff, 0xbe])), "+/++");
  const fromUrlSafe = decodeBase64Lenient("-_--");
  assert.ok(fromUrlSafe !== null);
  assert.deepEqual([...fromUrlSafe], [0xfb, 0xff, 0xbe]);
  const fromStandard = decodeBase64Lenient("+/++");
  assert.ok(fromStandard !== null);
  assert.deepEqual([...fromStandard], [0xfb, 0xff, 0xbe], "标准写法同样解得回");
});

test("多卡号序列的往返：小端、逐卡 4 字节", () => {
  const ids = [DRAGON, 1, 38033121, 4294967295];
  const bytes = u32sToBytes(ids);
  assert.equal(bytes.length, 16);
  assert.deepEqual([...bytes.slice(4, 8)], [1, 0, 0, 0], "第二组是卡号 1 的小端");
  assert.deepEqual(bytesToU32s(bytes), [...ids]);
  const text = encodeBase64(bytes);
  const decoded = decodeBase64Lenient(text);
  assert.ok(decoded !== null, "base64 解码成功");
  const back = bytesToU32s(decoded);
  assert.deepEqual(back, [...ids], "base64 往返一致");
});

test("空序列：字节为空、文本为空串、空串解回空数组", () => {
  assert.deepEqual([...u32sToBytes([])], []);
  assert.equal(encodeBase64(new Uint8Array([])), "");
  const bytes = decodeBase64Lenient("");
  assert.ok(bytes !== null);
  assert.deepEqual([...bytes], []);
  assert.deepEqual(bytesToU32s(bytes), []);
});

test("字节长度不是 4 的倍数 → bytesToU32s 返回 null", () => {
  assert.equal(bytesToU32s(new Uint8Array([1, 2, 3, 4, 5])), null);
  assert.equal(bytesToU32s(new Uint8Array([1, 2, 3])), null);
});

test("非法 base64：非字母表字符与残缺长度都返回 null", () => {
  assert.equal(decodeBase64Lenient("o6lX@Q=="), null, "@ 不在字母表");
  assert.equal(decodeBase64Lenient("o"), null, "单字符凑不出字节");
  assert.equal(decodeBase64Lenient("o6!"), null, "带非法字符的三字符");
});

test("非整除长度的合法 base64 也照常解码", () => {
  // 1 字节 → 2 个字符 + 填充；2 字节 → 3 个字符 + 填充；3 字节 → 4 个字符；跨组长 5 字节同理
  for (const length of [1, 2, 3, 5]) {
    const bytes = new Uint8Array(Array.from({ length }, (_, i) => (i + 7) * 13));
    const text = encodeBase64(bytes);
    const back = decodeBase64Lenient(text);
    assert.ok(back !== null, `长度 ${length}`);
    assert.deepEqual([...back], [...bytes], `长度 ${length} 往返`);
    const noPad = decodeBase64Lenient(text.replaceAll("=", ""));
    assert.ok(noPad !== null, `长度 ${length} 无填充`);
    assert.deepEqual([...noPad], [...bytes], `长度 ${length} 无填充往返`);
  }
});
