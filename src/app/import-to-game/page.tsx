import type { Metadata } from "next";
import Link from "next/link";
import { strings } from "../../lib/i18n/strings.zh-CN.ts";

// 导入到游戏指南：纯静态服务端组件，不依赖卡片库、除外链外不发请求（import-guide 规格）。
// 外链只挂已核实 URL，全部新标签页打开；未核实链接的工具只出现名称（Yadaze 失效的教训）。
// 文案按仓库约定全部经 strings 模块引用（scripts/conventions.test.ts 守卫），组件内只留 ASCII 域名。

// 指南内容修订日期：内容有实质更新时手动推进
const GUIDE_UPDATED_AT = "2026-12-22";

const guideLinkClass = "text-accent underline-offset-2 hover:underline";
const externalProps = { target: "_blank", rel: "noopener noreferrer" } as const;

export const metadata: Metadata = { title: strings.guide.title };

export default function ImportToGamePage() {
  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6">
      <header className="flex flex-col gap-2">
        <h1 className="text-2xl font-bold tracking-tight text-ink">{strings.guide.title}</h1>
        <p className="text-sm text-muted">{strings.guide.lead}</p>
      </header>

      <section className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-6">
        <h2 className="text-lg font-semibold text-ink">{strings.guide.officialTitle}</h2>
        <ol className="list-decimal space-y-3 pl-5 text-sm leading-relaxed text-ink">
          <li>
            {strings.guide.officialStep1Lead}
            <Link href="/editor" className={guideLinkClass}>
              {strings.home.openEditor}
            </Link>
            {strings.guide.officialStep1Tail}
          </li>
          <li>
            {strings.guide.officialStep2Lead}
            <a
              href="https://db.yugioh-card.com/"
              {...externalProps}
              className={guideLinkClass}
            >
              db.yugioh-card.com
            </a>
            {strings.guide.officialStep2Tail}
          </li>
          <li>
            {strings.guide.officialStep3Lead}
            <a
              href="https://github.com/DawnbrandBots/deck-transfer-for-master-duel"
              {...externalProps}
              className={guideLinkClass}
            >
              deck-transfer-for-master-duel
            </a>
            {strings.guide.officialStep3Tail}
          </li>
          <li>{strings.guide.officialStep4}</li>
          <li>{strings.guide.officialStep5}</li>
        </ol>
      </section>

      <section className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-6">
        <h2 className="text-lg font-semibold text-ink">{strings.guide.communityTitle}</h2>
        <ul className="flex flex-col gap-3 text-sm leading-relaxed text-ink">
          <li>
            {strings.guide.communityMdm}
            <a
              href="https://www.masterduelmeta.com/"
              {...externalProps}
              className={guideLinkClass + " ml-1"}
            >
              masterduelmeta.com
            </a>
          </li>
          <li>
            {strings.guide.communityUntapped}
            <a href="https://untapped.gg/" {...externalProps} className={guideLinkClass + " ml-1"}>
              untapped.gg
            </a>
          </li>
          <li>{strings.guide.communityApps}</li>
        </ul>
      </section>

      <section className="flex flex-col gap-2 rounded-2xl border border-line bg-surface p-6">
        <h2 className="text-lg font-semibold text-ink">{strings.guide.whyTitle}</h2>
        <div className="flex flex-col gap-2 text-sm leading-relaxed text-muted">
          <p>{strings.guide.whyPointer}</p>
          <p>{strings.guide.whyFragile}</p>
          <p>{strings.guide.whyOutsource}</p>
        </div>
      </section>

      <p className="text-xs text-muted">{strings.guide.updatedLine(GUIDE_UPDATED_AT)}</p>
    </div>
  );
}
