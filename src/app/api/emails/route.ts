import type { NextRequest } from "next/server";
import { listEmails } from "@/lib/email/queries";
import { apiHandler } from "@/lib/http";
import { emailQuerySchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

/**
 * GET /api/emails?accountId=&priority=URGENT,HIGH&status=unread|read|needs_action|waiting&q=&important=1&sort=recent|urgency&limit=&cursor=
 * Boîte globale multi-comptes, du plus récent au plus ancien.
 */
export const GET = apiHandler(async (req: NextRequest) => {
  const p = emailQuerySchema.parse(Object.fromEntries(req.nextUrl.searchParams));
  const page = await listEmails(
    { accountId: p.accountId, priority: p.priority, status: p.status, q: p.q, important: p.important === "1" },
    { limit: p.limit, cursor: p.cursor, sort: p.sort },
  );
  return Response.json(page);
});
