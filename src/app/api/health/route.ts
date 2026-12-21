import { apiHandler, ok } from "../../../server/api/responses.ts";
import { query } from "../../../server/db/pool.ts";
import { getHealth } from "../../../server/services/health.ts";

export const dynamic = "force-dynamic";

export const GET = apiHandler(async () => {
  const health = await getHealth(() => query("SELECT 1"));
  return ok(health, { headers: { "Cache-Control": "no-store" } });
});
