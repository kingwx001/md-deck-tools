import Link from "next/link";
import { CatalogStatus } from "../components/catalog/CatalogStatus.tsx";
import { strings } from "../lib/i18n/strings.zh-CN.ts";

type Entry = {
  title: string;
  lead: string;
  /** 没有地址的入口是尚未上线的功能，只展示不跳转 */
  href?: string;
  action?: string;
};

const entries: Entry[] = [
  {
    title: strings.home.entryEditorTitle,
    lead: strings.home.entryEditorLead,
    href: "/editor",
    action: strings.home.openEditor,
  },
  {
    title: strings.home.entryImportTitle,
    lead: strings.home.entryImportLead,
    // 编辑器读到 import 参数后自动展开导入面板
    href: "/editor?import=1",
    action: strings.home.openImport,
  },
  {
    title: strings.home.entryRecognizeTitle,
    lead: strings.home.entryRecognizeLead,
    // 识别与编解码全部在浏览器端完成，截图不上传
    href: "/recognize",
    action: strings.home.openRecognize,
  },
  {
    title: strings.home.entryDeckCodeTitle,
    lead: strings.home.entryDeckCodeLead,
    href: "/deck-code",
    action: strings.home.openDeckCode,
  },
];

export default function HomePage() {
  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-10 sm:px-6 sm:py-16">
      <section className="max-w-2xl">
        <h1 className="text-3xl font-bold tracking-tight text-ink sm:text-4xl">{strings.app.title}</h1>
        <p className="mt-4 text-base leading-7 text-muted">{strings.home.lead}</p>
        <div className="mt-6">
          <CatalogStatus />
        </div>
      </section>

      <section aria-labelledby="entries-heading" className="mt-12">
        <h2 id="entries-heading" className="text-sm font-semibold text-muted">
          {strings.home.entriesTitle}
        </h2>
        <ul className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {entries.map((entry) => (
            <li key={entry.title}>
              {entry.href ? <EntryLink entry={entry} href={entry.href} /> : <ComingSoonEntry entry={entry} />}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}

function EntryLink({ entry, href }: { entry: Entry; href: string }) {
  return (
    <Link
      href={href}
      className="group flex h-full flex-col rounded-2xl border border-line bg-surface p-6 outline-accent transition-colors hover:border-accent focus-visible:outline-2 focus-visible:outline-offset-2"
    >
      <h3 className="text-lg font-semibold text-ink">{entry.title}</h3>
      <p className="mt-2 flex-1 text-sm leading-6 text-muted">{entry.lead}</p>
      <span className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-accent">
        {entry.action}
        <svg
          aria-hidden="true"
          viewBox="0 0 16 16"
          className="h-4 w-4 transition-transform group-hover:translate-x-0.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M3 8h10M9 4l4 4-4 4" />
        </svg>
      </span>
    </Link>
  );
}

function ComingSoonEntry({ entry }: { entry: Entry }) {
  return (
    <div
      aria-disabled="true"
      className="flex h-full flex-col rounded-2xl border border-dashed border-line bg-surface p-6"
    >
      <div className="flex items-start justify-between gap-3">
        <h3 className="text-lg font-semibold text-ink">{entry.title}</h3>
        <span className="shrink-0 rounded-full bg-sunken px-2.5 py-0.5 text-xs font-medium text-muted">
          {strings.nav.comingSoon}
        </span>
      </div>
      <p className="mt-2 flex-1 text-sm leading-6 text-muted">{entry.lead}</p>
    </div>
  );
}
