// 分享标识：12 位 Crockford base32 小写字符（不含 i、l、o、u），加密安全随机数生成。
import { randomBytes } from "node:crypto";

export const SHARE_ID_ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";
export const SHARE_ID_LENGTH = 12;
export const SHARE_ID_PATTERN = /^[0-9a-hjkmnp-tv-z]{12}$/;

export function generateShareId(bytes: Uint8Array = randomBytes(SHARE_ID_LENGTH)): string {
  if (bytes.length < SHARE_ID_LENGTH) {
    throw new Error(`生成分享标识至少需要 ${SHARE_ID_LENGTH} 字节随机数`);
  }
  let id = "";
  // 每字节 256 种取值恰好是 32 的 8 倍，取低 5 位无模偏差
  for (let i = 0; i < SHARE_ID_LENGTH; i += 1) {
    id += SHARE_ID_ALPHABET[bytes[i] & 31];
  }
  return id;
}
