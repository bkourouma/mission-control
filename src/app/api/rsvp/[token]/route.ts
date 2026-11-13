import type { NextRequest } from "next/server";
import { getRsvpView, respondRsvp } from "@/lib/crm/rsvp";
import { rsvpSchema } from "@/lib/crm/schemas";
import { apiHandler, readJson } from "@/lib/http";

export const dynamic = "force-dynamic";

/** PUBLIC (le jeton du lien fait office de clé) : voir son invitation. N'expose que l'invité lui-même et l'événement. */
export const GET = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/rsvp/[token]">) => {
  const { token } = await ctx.params;
  return Response.json(await getRsvpView(token), { headers: { "Cache-Control": "no-store" } });
});

/** PUBLIC : répondre (je viens / peut-être / je ne peux pas). */
export const POST = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/rsvp/[token]">) => {
  const { token } = await ctx.params;
  return Response.json(await respondRsvp(token, rsvpSchema.parse(await readJson(req))), { headers: { "Cache-Control": "no-store" } });
});
