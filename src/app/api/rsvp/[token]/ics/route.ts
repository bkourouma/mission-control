import type { NextRequest } from "next/server";
import { rsvpIcs } from "@/lib/crm/rsvp";
import { apiHandler } from "@/lib/http";

export const dynamic = "force-dynamic";

/** PUBLIC : « Ajouter à mon agenda » (fichier .ics). */
export const GET = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/rsvp/[token]/ics">) => {
  const { token } = await ctx.params;
  const { filename, ics } = await rsvpIcs(token);
  return new Response(ics, { headers: { "Content-Type": "text/calendar; charset=utf-8", "Content-Disposition": `attachment; filename="${filename}"`, "Cache-Control": "no-store" } });
});
