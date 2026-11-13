import type { NextRequest } from "next/server";
import { optOutByToken } from "@/lib/crm/rsvp";
import { apiHandler } from "@/lib/http";

export const dynamic = "force-dynamic";

/** PUBLIC : « Ne plus recevoir d'invitations ». */
export const POST = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/rsvp/[token]/optout">) => {
  const { token } = await ctx.params;
  await optOutByToken(token);
  return new Response(null, { status: 204 });
});
