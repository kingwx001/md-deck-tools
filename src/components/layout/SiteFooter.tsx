"use client";

import { useManifest } from "../../hooks/use-manifest.ts";
import { banlistSourceLabel, strings } from "../../lib/i18n/strings.zh-CN.ts";

const generatedAtFormatter = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" });

function formatGeneratedAt(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : generatedAtFormatter.format(date);
}

export function SiteFooter() {
  const state = useManifest();
  const manifest = state.status === "ready" ? state.manifest : null;
  // 清单还没取到时，三个字段统一显示同一个占位文案
  const pendingText = state.status === "loading" ? strings.common.loading : strings.common.unavailable;

  return (
    <footer className="mt-auto border-t border-line bg-surface">
      <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-6 text-xs text-muted sm:px-6 md:flex-row md:items-start md:justify-between">
        <p className="max-w-2xl leading-5">{strings.footer.sources}</p>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 md:text-right">
          <dt className="font-medium">{strings.footer.catalogVersion}</dt>
          <dd className="font-mono tabular-nums text-ink">
            {manifest ? manifest.version : pendingText}
          </dd>
          <dt className="font-medium">{strings.footer.generatedAt}</dt>
          <dd className="tabular-nums text-ink">
            {manifest ? formatGeneratedAt(manifest.generatedAt) : pendingText}
          </dd>
          <dt className="font-medium">{strings.footer.banlistVersion}</dt>
          <dd className="text-ink">
            {manifest
              ? strings.footer.banlistLabel(banlistSourceLabel(manifest.banlist.source), manifest.banlist.date)
              : pendingText}
          </dd>
        </dl>
      </div>
    </footer>
  );
}
