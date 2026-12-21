import type { Metadata } from "next";
import { RecognizeShell } from "../../components/recognize/RecognizeShell.tsx";
import { strings } from "../../lib/i18n/strings.zh-CN.ts";

export const metadata: Metadata = {
  title: `${strings.recognize.title} - ${strings.app.title}`,
  description: strings.recognize.lead,
};

export default function RecognizePage() {
  return <RecognizeShell />;
}
