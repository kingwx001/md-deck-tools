import type { Metadata } from "next";
import { EditorShell } from "../../components/editor/EditorShell.tsx";
import { strings } from "../../lib/i18n/strings.zh-CN.ts";

export const metadata: Metadata = {
  title: `${strings.nav.editor} - ${strings.app.title}`,
  description: strings.home.entryEditorLead,
};

export default async function EditorPage({
  searchParams,
}: {
  searchParams: Promise<{ import?: string | string[] }>;
}) {
  const params = await searchParams;
  const importParam = Array.isArray(params.import) ? params.import[0] : params.import;
  return <EditorShell initialImportOpen={importParam === "1"} />;
}
