// 底层编解码：uint32 卡号序列 ↔ 小端字节 ↔ base64 文本。
// 注意：官方卡组码是 Konami 服务端上的卡组记录指针，本身不含卡表；它与 YDKE
// 链接共用的只是这里的 u32 / base64 原语。YDKE 在流传中常被 URL 编码器改写
// 字母表（+/ → -_）或截掉填充，所以解码是「宽松」的：两种字母表、有无填充都接受。
// 不用 atob / Buffer：这段代码在浏览器与 Node 测试里同时运行，只用两端都有的 API。
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

const INDEX = new Map<string, number>([...ALPHABET].map((ch, value) => [ch, value] as const));

/** 卡号序列 → 小端字节（YDKE 与官方卡组码的卡序存储格式） */
export function u32sToBytes(ids: readonly number[]): Uint8Array {
  const out = new Uint8Array(ids.length * 4);
  const view = new DataView(out.buffer);
  ids.forEach((id, i) => view.setUint32(i * 4, id, true));
  return out;
}

/** 小端字节 → 卡号序列；长度不是 4 的倍数时返回 null（数据损坏） */
export function bytesToU32s(bytes: Uint8Array): number[] | null {
  if (bytes.length % 4 !== 0) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out: number[] = [];
  for (let offset = 0; offset < bytes.length; offset += 4) {
    out.push(view.getUint32(offset, true));
  }
  return out;
}

/** 标准 base64 编码（带填充），YDKE 生成与官方卡组码都用它 */
export function encodeBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : undefined;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : undefined;
    out += ALPHABET[b0 >> 2];
    out += ALPHABET[(b0 & 3) << 4 | (b1 === undefined ? 0 : b1 >> 4)];
    out += b1 === undefined ? "=" : ALPHABET[(b1 & 15) << 2 | (b2 === undefined ? 0 : b2 >> 6)];
    out += b2 === undefined ? "=" : ALPHABET[b2 & 63];
  }
  return out;
}

/** 宽松 base64 解码：标准与 URL 安全字母表、有无填充；遇到解不开的字符返回 null */
export function decodeBase64Lenient(text: string): Uint8Array | null {
  let normalized = "";
  for (const ch of text) {
    if (ch === "=") break; // 填充只在末尾，遇到即停（也容忍填充后还有内容之外的写法由调用方裁剪）
    if (ch === "-") {
      normalized += "+";
    } else if (ch === "_") {
      normalized += "/";
    } else {
      normalized += ch;
    }
  }
  if (normalized.length % 4 === 1) return null; // 剩 1 个字符凑不出完整字节
  let acc = 0;
  let bits = 0;
  const out: number[] = [];
  for (const ch of normalized) {
    const value = INDEX.get(ch);
    if (value === undefined) return null;
    acc = (acc << 6) | value;
    bits += 6;
    while (bits >= 8) {
      bits -= 8;
      out.push((acc >> bits) & 0xff);
      acc &= (1 << bits) - 1; // 丢掉已输出的高位，acc 只保留还没凑满一个字节的尾部
    }
  }
  return new Uint8Array(out);
}
