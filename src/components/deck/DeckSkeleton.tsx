import { strings } from "../../lib/i18n/strings.zh-CN.ts";

// 卡组骨架屏：按只读卡组的布局（标题行 + 操作按钮 + 三区卡槽）预留占位，
// 卡片库等异步数据就绪时内容原地替换，避免整页跳动。脉冲动效同样受 motion-safe 门控。

const pulse = "motion-safe:animate-pulse bg-sunken";

/** 标题行占位：卡组名横条 + 只读徽标圆点 + 三个操作按钮横条 */
function HeaderSkeleton() {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3" aria-hidden="true">
      <div className="flex min-w-0 flex-wrap items-center gap-3">
        <div className={`h-8 w-52 rounded-lg ${pulse}`} />
        <div className={`h-5 w-16 rounded-full ${pulse}`} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className={`h-9 w-28 rounded-lg ${pulse}`} />
        <div className={`h-9 w-24 rounded-lg ${pulse}`} />
        <div className={`h-9 w-24 rounded-lg ${pulse}`} />
      </div>
    </div>
  );
}

/** 一个区的骨架：区名横条 + 卡槽网格（列数与 DeckZonesGrid 一致） */
function ZoneSkeleton({ label, slots }: { label: string; slots: number }) {
  return (
    <section aria-label={label} className="rounded-2xl border border-line bg-surface p-4">
      <div className="flex items-baseline justify-between gap-3">
        <div className={`h-5 w-16 rounded ${pulse}`} />
        <div className={`h-5 w-14 rounded ${pulse}`} />
      </div>
      <ul className="mt-3 grid grid-cols-4 gap-2 sm:grid-cols-6 md:grid-cols-8">
        {Array.from({ length: slots }, (_, index) => (
          <li key={index} className="flex flex-col gap-1">
            <div className="aspect-[2/3] w-full rounded-sm bg-sunken motion-safe:animate-pulse" />
            <div className={`h-3.5 w-full rounded ${pulse}`} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** 卡组骨架屏容器：role=status 把加载语义传给读屏，aria-label 复用通用加载文案 */
export function DeckSkeleton() {
  return (
    <div role="status" aria-busy="true" aria-label={strings.common.loading} className="flex flex-col gap-6">
      <span className="sr-only">{strings.common.loading}</span>
      <HeaderSkeleton />
      <div className={`h-24 rounded-2xl border border-line bg-surface p-4 ${pulse}`} aria-hidden="true" />
      <div className="flex flex-col gap-4">
        <ZoneSkeleton label={strings.deck.main} slots={8} />
        <ZoneSkeleton label={strings.deck.extra} slots={4} />
        <ZoneSkeleton label={strings.deck.side} slots={2} />
      </div>
    </div>
  );
}
