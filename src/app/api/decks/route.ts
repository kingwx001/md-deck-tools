import { apiHandler, ok } from "../../../server/api/responses.ts";
import { getClientIp, getShareService, readJsonBody } from "../../../server/services/shares.ts";

export const dynamic = "force-dynamic";

export const POST = apiHandler(async (request: Request) => {
  const body = await readJsonBody(request);
  const saved = await getShareService().saveShare(body, getClientIp(request));
  return ok(saved, { status: 201 });
});
