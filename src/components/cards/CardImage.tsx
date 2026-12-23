"use client";

/* eslint-disable @next/next/no-img-element -- 设计决策 12：外域 CDN 卡图用原生 <img>，不走 next/image */
import { useEffect, useRef, useState } from "react";
import {
  CARD_IMAGE_SIZES,
  cardImageFallbackUrl,
  cardImagePrimaryUrl,
  type CardImageLang,
  type CardImageSize,
} from "../../lib/catalog/image-sources.ts";

type CardImageProps = {
  cardId: number;
  /** MD 异画 / 出框卡的变体卡图 image id；省略或 null 显示主图。图源按 image id 出图，变体直接可取 */
  artId?: number | null;
  alt: string;
  size?: CardImageSize;
  lang?: CardImageLang;
  /** 首屏就可见的卡片可以关闭懒加载 */
  eager?: boolean;
  className?: string;
};

// 0 = 主图源，1 = 备用图源，2 = 两者都失败后的占位图
type LoadStage = 0 | 1 | 2;

type Attempt = { imageId: number; stage: LoadStage };

function nextStage(stage: LoadStage): LoadStage {
  return stage === 0 ? 1 : 2;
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
  // 实际取图用变体 id（异画 / 出框）；主图为卡号本身。卡号仍用于占位语义与调用方 key
  const imageId = artId ?? cardId;
  // 取图目标变化时从主图源重新开始；把 image id 与阶段存在一起，省得调用方加 key
  const [attempt, setAttempt] = useState<Attempt>({ imageId, stage: 0 });
  const imageRef = useRef<HTMLImageElement>(null);
  const stage: LoadStage = attempt.imageId === imageId ? attempt.stage : 0;
  const { width, height } = CARD_IMAGE_SIZES[size];

  useEffect(() => {
    const image = imageRef.current;
    // 图片在 React 接管之前就已加载失败时（脚本加载慢、 DNS 直接失败），onError 收不到事件。
    // 挂载后补查一次：complete 为真却没有像素，就是已经失败。currentSrc 为空表示懒加载的图还没开始请求。
    if (!image || !image.complete || image.naturalWidth !== 0 || image.currentSrc === "") return;
    // 失败在哪一级以 DOM 里实际的 src 为准：开发模式 StrictMode 会把 effect 连跑两次，
    // 第二次时 DOM 还没重绘，按组件状态推算就会连跳两级、直接显示占位图
    const failedStage: LoadStage =
      image.getAttribute("src") === cardImagePrimaryUrl(imageId, size, lang) ? 0 : 1;
    setAttempt({ imageId, stage: nextStage(failedStage) });
  }, [imageId, size, lang]);

  if (stage === 2) {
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
      src={stage === 0 ? cardImagePrimaryUrl(imageId, size, lang) : cardImageFallbackUrl(imageId)}
      alt={alt}
      width={width}
      height={height}
      loading={eager ? "eager" : "lazy"}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setAttempt({ imageId, stage: nextStage(stage) })}
      className={`rounded-sm bg-sunken object-contain ${className}`}
    />
  );
}
