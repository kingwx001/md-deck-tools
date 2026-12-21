import { apiHandler, ok } from "../../../../server/api/responses.ts";
import { getShareService } from "../../../../server/services/shares.ts";

export const dynamic = "force-dynamic";

export const GET = apiHandler(async (_request: Request, context: { params: Promise<{ id: string }> }) => {
  const { id } = await context.params;
  const share = await getShareService().getShare(id);
  return ok(share, { headers: { "Cache-Control": "no-store" } });
});
