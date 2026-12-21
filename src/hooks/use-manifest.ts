"use client";

import { useEffect, useState } from "react";
import { CATALOG_PATHS } from "../lib/catalog/paths.ts";
import { parseManifest } from "../lib/catalog/manifest.ts";
import type { CatalogManifest } from "../lib/catalog/types.ts";

export type ManifestState =
  | { status: "loading" }
  | { status: "ready"; manifest: CatalogManifest }
  | { status: "error" };

/**
 * 读取 public/data/manifest.json，供页脚显示卡片库版本。
 * 只有页脚用得到版本信息，所以单独取这份很小的清单，不为此加载整份 cards.json。
 */
export function useManifest(): ManifestState {
  const [state, setState] = useState<ManifestState>({ status: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    fetch(CATALOG_PATHS.manifest, { cache: "no-cache", signal: controller.signal })
      .then((response) => {
        if (!response.ok) throw new Error(`manifest request failed: ${response.status}`);
        return response.json() as Promise<unknown>;
      })
      .then((value: unknown) => {
        const manifest = parseManifest(value);
        if (controller.signal.aborted) return;
        setState(manifest ? { status: "ready", manifest } : { status: "error" });
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setState({ status: "error" });
      });
    return () => controller.abort();
  }, []);

  return state;
}
