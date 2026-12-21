import type { Metadata } from "next";
import "./globals.css";
import { SiteFooter } from "../components/layout/SiteFooter.tsx";
import { SiteHeader } from "../components/layout/SiteHeader.tsx";
import { strings } from "../lib/i18n/strings.zh-CN.ts";

export const metadata: Metadata = {
  title: {
    default: strings.app.title,
    template: `%s · ${strings.app.title}`,
  },
  description: strings.app.description,
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="zh-CN">
      <body className="flex min-h-screen flex-col">
        <SiteHeader />
        <main className="flex-1">{children}</main>
        <SiteFooter />
      </body>
    </html>
  );
}
