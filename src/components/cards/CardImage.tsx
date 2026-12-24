"use client";

/* eslint-disable @next/next/no-img-element -- 设计决策 12：外域 CDN 卡图用原生 <img>，不走 next/image */
import { useEffect, useMemo, useRef, useState } from "react";
import {
  CARD_IMAGE_SIZES,
  cardImageFallbackUrl,
  cardImagePrimaryUrl,
  mdmArtImageUrl,
  type CardImageLang,
  type CardImageSize,
} from "../../lib/catalog/image-sources.ts";

type CardImageProps = {
  cardId: number;
  /** 变体卡图 id：数字 = MD 异画 / 出框卡的 YGOPRODeck image id，字符串 = MDM 补充异画的 imgserv 图 id；
   *  省略或 null 显示主图 */
  artId?: number | string | null;
  alt: string;
  size?: CardImageSize;
  lang?: CardImageLang;
  /** 首屏就可见的卡片可以关闭懒加载 */
  eager?: boolean;
  className?: string;
};

/** 取图地址按序级联，全失败后显示占位图。主图两源（百鸽 → YGOPRODeck）；
 *  MDM 补充异画先走 imgserv 出变体图，失败回落到主图的两源（图不对但至少有卡可看） */
function sourceUrls(cardId: number, artId: number | string | null, size: CardImageSize, lang: CardImageLang): string[] {
  if (typeof artId === "string") {
    return [mdmArtImageUrl(artId, size), cardImagePrimaryUrl(cardId, size, lang), cardImageFallbackUrl(cardId)];
  }
  const imageId = artId ?? cardId;
  return [cardImagePrimaryUrl(imageId, size, lang), cardImageFallbackUrl(imageId)];
}

export function CardImage({
  cardId,
  artId = null,
  alt,
  size = "half",
  lang = "sc",
  eager = false,
  className = "h-auto w-full",
}: CardImageProps) {
  const urls = useMemo(() => sourceUrls(cardId, artId, size, lang), [cardId, artId, size, lang]);
  // 取图目标变化时从第一级重新开始；把目标标识与阶段存在一起，省得调用方加 key
  const target = `${cardId}|${artId ?? ""}|${size}|${lang}`;
  const [attempt, setAttempt] = useState<{ target: string; stage: number }>({ target, stage: 0 });
  const imageRef = useRef<HTMLImageElement>(null);
  const stage = attempt.target === target ? attempt.stage : 0;
  const { width, height } = CARD_IMAGE_SIZES[size];

  useEffect(() => {
    const image = imageRef.current;
    // 图片在 React 接管之前就已加载失败时（脚本加载慢、 DNS 直接失败），onError 收不到事件。
    // 挂载后补查一次：complete 为真却没有像素，就是已经失败。currentSrc 为空表示懒加载的图还没开始请求。
    if (!image || !image.complete || image.naturalWidth !== 0 || image.currentSrc === "") return;
    // 失败在哪一级以 DOM 里实际的 src 为准：开发模式 StrictMode 会把 effect 连跑两次，
    // 第二次时 DOM 还没重绘，按组件状态推算就会连跳两级、直接显示占位图
    const src = image.getAttribute("src") ?? "";
    const failedStage = urls.indexOf(src);
    setAttempt({ target, stage: (failedStage === -1 ? stage : failedStage) + 1 });
  }, [urls, target, stage]);

  if (stage >= urls.length) {
    return (
      <div
        role="img"
        aria-label={alt}
        style={{ aspectRatio: `${width} / ${height}` }}
        className={`flex items-center justify-center rounded-sm bg-sunken text-muted ${className}`}
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className="h-1/3 w-1/3"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <rect x="6" y="3" width="12" height="18" rx="1.5" />
          <path d="M9 8.5h6M9 12.5h6M12 16.5h.01" />
        </svg>
      </div>
    );
  }

  return (
    <img
      ref={imageRef}
      src={urls[stage]}
      alt={alt}
      width={width}
      height={height}
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setAttempt({ target, stage: stage + 1 })}
      className={`rounded-sm bg-sunken object-contain ${className}`}
    />
  );
}
