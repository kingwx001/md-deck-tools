// 卡图图源地址。展示用的卡图全部来自外部 CDN，地址只在这里拼，换图源只改这个文件。
//
// 2026-12-21 用 curl 核实的结果（卡号 89631139）：
//   https://cdn.233.momobako.com/ygoimg/sc/89631139.webp          200 image/webp  680×986  约 93 KB（原图）
//   https://cdn.233.momobako.com/ygoimg/sc/89631139.webp!half     200 image/webp  200×290  约 11 KB
//   https://cdn.233.momobako.com/ygoimg/sc/89631139.webp!thumb2   200 image/webp   82×120  约 3 KB
//   sc / jp / en 三个目录的后缀写法相同；带 Referer 请求结果一致（没有防盗链）。
//   响应没有 Access-Control-Allow-Origin，所以浏览器端不能把它画到 canvas 上读像素。
//   https://images.ygoprodeck.com/images/cards_small/89631139.jpg 200 image/jpeg  268×391  约 25 KB
//   images.ygoprodeck.com 下没有 cards_tsmall 目录（404）；卡图只对 ygoprodeck.com 放行跨域。
//   https://imgserv.duellinksmeta.com/v2/mdm/card/{_id}?width=600  200 image/webp（MDM 补充异画，2026-12-24 核实）
//   任意 width 都接受（超源图宽就回原尺寸 420×612）；小宽度走 302 → wsrv.nl 中转，fetch 与 <img> 都会自动跟随。

export type CardImageSize = "thumb" | "half" | "full";
export type CardImageLang = "sc" | "jp" | "en";

/** 每个尺寸的原图像素尺寸，作为 <img> 的 width / height，避免加载时布局抖动 */
export const CARD_IMAGE_SIZES: Record<CardImageSize, { width: number; height: number }> = {
  thumb: { width: 82, height: 120 },
  half: { width: 200, height: 290 },
  full: { width: 680, height: 986 },
};

const MOMOBAKO_BASE = "https://cdn.233.momobako.com/ygoimg";
const YGOPRODECK_SMALL_BASE = "https://images.ygoprodeck.com/images/cards_small";
const MDM_IMAGE_BASE = "https://imgserv.duellinksmeta.com/v2/mdm/card";
/** pHash 参考图的取图宽度：MDM 源图本身就 420 宽，600 只是保险值 */
export const MDM_ART_HASH_WIDTH = 600;

const MOMOBAKO_SUFFIX: Record<CardImageSize, string> = {
  thumb: "!thumb2",
  half: "!half",
  full: "",
};

/** 主图源：百鸽 CDN，按语言目录取卡图（简中目录里没有的卡会 404，由组件回退到备用图源） */
export function cardImagePrimaryUrl(cardId: number, size: CardImageSize, lang: CardImageLang): string {
  return `${MOMOBAKO_BASE}/${lang}/${cardId}.webp${MOMOBAKO_SUFFIX[size]}`;
}

/** 备用图源：YGOPRODeck 小图，只有一个尺寸 */
export function cardImageFallbackUrl(cardId: number): string {
  return `${YGOPRODECK_SMALL_BASE}/${cardId}.jpg`;
}

/** MDM 补充异画图源（imgserv 代理，按 MDM 条目 _id 出图）；宽度跟展示尺寸走，超源图宽时源图原样返回 */
export function mdmArtImageUrl(artId: string, size: CardImageSize): string {
  return `${MDM_IMAGE_BASE}/${artId}?width=${CARD_IMAGE_SIZES[size].width}`;
}

/** MDM 补充异画的 pHash 参考图地址：展示尺寸表之外固定用 MDM_ART_HASH_WIDTH */
export function mdmArtHashUrl(artId: string): string {
  return `${MDM_IMAGE_BASE}/${artId}?width=${MDM_ART_HASH_WIDTH}`;
}
