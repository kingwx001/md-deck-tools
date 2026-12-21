// /deck 查看页参数解析：优先级 s（服务端分享） > d（内嵌链接） > code（官方卡组码占位）。
import { decodeShareLink } from "./links.ts";

export type DeckViewRequest =
  | { kind: "remote"; id: string }
  | { kind: "embedded"; main: number[]; extra: number[]; side: number[]; name: string }
  | { kind: "code"; code: string }
  | { kind: "invalid" };

export function resolveDeckView(params: { get(key: string): string | null }): DeckViewRequest {
  const s = params.get("s")?.trim();
  if (s) return { kind: "remote", id: s };

  const d = params.get("d");
  if (d !== null && d.trim() !== "") {
    const decoded = decodeShareLink(params);
    if (!decoded.ok) return { kind: "invalid" };
    return { kind: "embedded", main: decoded.main, extra: decoded.extra, side: decoded.side, name: decoded.name };
  }

  const code = params.get("code")?.trim();
  if (code) return { kind: "code", code };

  return { kind: "invalid" };
}
