"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { strings } from "../../lib/i18n/strings.zh-CN.ts";

const navItems = [
  { href: "/", label: strings.nav.home },
  { href: "/editor", label: strings.nav.editor },
  { href: "/recognize", label: strings.nav.recognize },
  { href: "/deck-code", label: strings.nav.deckCode },
];

export function SiteHeader() {
  const pathname = usePathname();
  // 首页只匹配根路径；其余条目按前缀匹配，/deck 这类页面不点亮任何导航项
  const isCurrent = (href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href));

  return (
    <header className="border-b border-line bg-surface">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <Link
          href="/"
          className="rounded-md text-lg font-bold tracking-tight text-ink outline-accent focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          {strings.app.title}
        </Link>
        <nav aria-label={strings.nav.label}>
          <ul className="flex gap-1">
            {navItems.map((item) => {
              const current = isCurrent(item.href);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    aria-current={current ? "page" : undefined}
                    className={`rounded-md px-3 py-1.5 text-sm font-medium outline-accent transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 ${
                      current ? "bg-accent-soft text-accent" : "text-muted hover:bg-sunken hover:text-ink"
                    }`}
                  >
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>
      </div>
    </header>
  );
}
