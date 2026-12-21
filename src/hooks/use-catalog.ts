"use client";

import { useCallback, useEffect, useState } from "react";
import { loadCatalog, type Catalog } from "../lib/catalog/load.ts";

export type CatalogState =
  | { status: "loading" }
  | { status: "ready"; catalog: Catalog }
  | { status: "error" };

/**
 * 读取当前会话的卡片库（cards.json + banlist.json）。
 * 加载器在模块层去重，StrictMode 把 effect 连跑两次也只发出一次请求；
 * 失败的结果不缓存，retry 直接再调 loadCatalog 就会重新请求。
 */
export function useCatalog(): { state: CatalogState; retry: () => void } {
  const [state, setState] = useState<CatalogState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    loadCatalog().then((result) => {
      if (!active) return;
      setState(result.ok ? { status: "ready", catalog: result.catalog } : { status: "error" });
    });
    return () => {
      active = false;
    };
  }, [attempt]);

  const retry = useCallback(() => {
    // 重试是用户事件：在这里把界面切回加载态，effect 只负责发起请求
    setState({ status: "loading" });
    setAttempt((attempt) => attempt + 1);
  }, []);
  return { state, retry };
}
