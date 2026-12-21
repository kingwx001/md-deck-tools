// 浏览器端调用分享 API 的封装；注入 fetch 便于 node --test 覆盖网络错误与各状态码。
import type { Deck } from "../deck/types.ts";

export interface SharedDeckPayload {
  id: string;
  name: string;
  main: number[];
  extra: number[];
  side: number[];
  createdAt: string;
  lastAccessedAt: string;
}

export type SaveShareResult =
  | { ok: true; id: string }
  | { ok: false; reason: "network" | "rejected" };

export type LoadShareResult =
  | { ok: true; share: SharedDeckPayload }
  | { ok: false; reason: "not-found" | "failed" };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isNumberArray(value: unknown): value is number[] {
  return Array.isArray(value) && value.every((item) => typeof item === "number");
}

export function parseSharedDeck(value: unknown): SharedDeckPayload | null {
  if (!isRecord(value)) return null;
  if (
    typeof value.id !== "string" ||
    typeof value.name !== "string" ||
    !isNumberArray(value.main) ||
    !isNumberArray(value.extra) ||
    !isNumberArray(value.side) ||
    typeof value.createdAt !== "string" ||
    typeof value.lastAccessedAt !== "string"
  ) {
    return null;
  }
  return {
    id: value.id,
    name: value.name,
    main: value.main,
    extra: value.extra,
    side: value.side,
    createdAt: value.createdAt,
    lastAccessedAt: value.lastAccessedAt,
  };
}

export async function saveDeckShare(
  deck: Pick<Deck, "name" | "main" | "extra" | "side">,
  fetchImpl: typeof fetch = fetch,
): Promise<SaveShareResult> {
  let response: Response;
  try {
    response = await fetchImpl("/api/decks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: deck.name, main: deck.main, extra: deck.extra, side: deck.side }),
    });
  } catch {
    return { ok: false, reason: "network" };
  }

  if (response.ok) {
    try {
      const body: unknown = await response.json();
      if (isRecord(body) && isRecord(body.data) && typeof body.data.id === "string") {
        return { ok: true, id: body.data.id };
      }
    } catch {
      // 落到下面的 network 失败
    }
    return { ok: false, reason: "network" };
  }
  if (response.status >= 400 && response.status < 500) {
    return { ok: false, reason: "rejected" };
  }
  return { ok: false, reason: "network" };
}

export async function fetchDeckShare(
  id: string,
  fetchImpl: typeof fetch = fetch,
): Promise<LoadShareResult> {
  let response: Response;
  try {
    response = await fetchImpl(`/api/decks/${encodeURIComponent(id)}`, { cache: "no-store" });
  } catch {
    return { ok: false, reason: "failed" };
  }
  if (response.status === 404) return { ok: false, reason: "not-found" };
  if (!response.ok) return { ok: false, reason: "failed" };
  try {
    const body: unknown = await response.json();
    const share = isRecord(body) ? parseSharedDeck(body.data) : null;
    return share !== null ? { ok: true, share } : { ok: false, reason: "failed" };
  } catch {
    return { ok: false, reason: "failed" };
  }
}
