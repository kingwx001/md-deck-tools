import { DeckViewer, type DeckViewerParams } from "../../components/deck/DeckViewer.tsx";

function firstValue(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export default async function DeckPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  const params: DeckViewerParams = {
    s: firstValue(query.s),
    d: firstValue(query.d),
    n: firstValue(query.n),
    code: firstValue(query.code),
  };
  return <DeckViewer params={params} />;
}
