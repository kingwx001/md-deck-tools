// GET /api/deck-code?code=<官方卡组码>：查询代理薄壳，编排见 server/services/deck-code.ts。
import { deckCodeService } from "../../../server/services/deck-code.ts";
import { getClientIp } from "../../../server/services/shares.ts";
import { apiHandler, ok } from "../../../server/api/responses.ts";

export const dynamic = "force-dynamic";

export const GET = apiHandler(async (request: Request) => {
  const code = new URL(request.url).searchParams.get("code") ?? "";
  return ok(await deckCodeService.lookup(code, getClientIp(request)));
});
