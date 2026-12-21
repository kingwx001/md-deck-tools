import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchDeckShare, saveDeckShare } from "./api-client.ts";

const DECK = { name: "测试", main: [89631139], extra: [], side: [] };
const SHARE = {
  id: "abcdefghjkmn",
  name: "测试",
  main: [89631139],
  extra: [],
  side: [],
  createdAt: "2026-12-21T08:00:00.000Z",
  lastAccessedAt: "2026-12-21T08:00:00.000Z",
};

test("saveDeckShare：201 返回 id；4xx 归 rejected；5xx 与网络异常归 network", async () => {
  let sentBody = "";
  const okFetch: typeof fetch = async (_url, init) => {
    sentBody = String(init?.body);
    return Response.json({ data: { id: "abcdefghjkmn" } }, { status: 201 });
  };
  assert.deepEqual(await saveDeckShare(DECK, okFetch), { ok: true, id: "abcdefghjkmn" });
  assert.deepEqual(JSON.parse(sentBody), DECK);

  assert.deepEqual(await saveDeckShare(DECK, async () => Response.json({}, { status: 400 })), {
    ok: false,
    reason: "rejected",
  });
  assert.deepEqual(await saveDeckShare(DECK, async () => Response.json({}, { status: 429 })), {
    ok: false,
    reason: "rejected",
  });
  assert.deepEqual(await saveDeckShare(DECK, async () => Response.json({}, { status: 503 })), {
    ok: false,
    reason: "network",
  });
  assert.deepEqual(
    await saveDeckShare(DECK, async () => {
      throw new TypeError("Failed to fetch");
    }),
    { ok: false, reason: "network" },
  );
});

test("fetchDeckShare：200 解析完整分享；404 归 not-found；坏载荷/500/断网归 failed", async () => {
  assert.deepEqual(await fetchDeckShare("abcdefghjkmn", async () => Response.json({ data: SHARE })), {
    ok: true,
    share: SHARE,
  });
  assert.deepEqual(await fetchDeckShare("000000000000", async () => Response.json({}, { status: 404 })), {
    ok: false,
    reason: "not-found",
  });
  assert.deepEqual(
    await fetchDeckShare("abcdefghjkmn", async () => Response.json({ data: { id: "x", main: "bad" } })),
    { ok: false, reason: "failed" },
  );
  assert.deepEqual(await fetchDeckShare("abcdefghjkmn", async () => Response.json({}, { status: 500 })), {
    ok: false,
    reason: "failed",
  });
  assert.deepEqual(
    await fetchDeckShare("abcdefghjkmn", async () => {
      throw new Error("offline");
    }),
    { ok: false, reason: "failed" },
  );
});
