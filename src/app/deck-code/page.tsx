import type { Metadata } from "next";
import { DeckCodeLookup } from "../../components/deck-code/DeckCodeLookup.tsx";
import { strings } from "../../lib/i18n/strings.zh-CN.ts";

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export const metadata: Metadata = { title: strings.nav.deckCode };

export default async function DeckCodePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  return <DeckCodeLookup initialCode={firstValue(query.code)} />;
}
