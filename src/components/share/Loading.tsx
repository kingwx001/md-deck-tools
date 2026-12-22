"use client";

/** 转圈加载指示器。动效用 motion-safe 门控：系统开启减少动效时显示静态圆弧，不旋转。 */
export function LoadingSpinner({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 16 16" className={`motion-safe:animate-spin ${className}`} fill="none">
      <circle cx="8" cy="8" r="6.5" stroke="currentColor" strokeOpacity="0.25" strokeWidth="2" />
      <path d="M14.5 8A6.5 6.5 0 0 0 8 1.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
    </svg>
  );
}

/** 带转圈图标的加载状态行（role=status），异步区块的轻量加载态；骨架屏用 DeckSkeleton */
export function LoadingStatus({ message, className = "" }: { message: string; className?: string }) {
  return (
    <p role="status" className={`flex items-center gap-2 text-sm text-muted ${className}`}>
      <LoadingSpinner />
      {message}
    </p>
  );
}
