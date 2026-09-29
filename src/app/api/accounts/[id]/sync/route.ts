import type { NextRequest } from "next/server";
import { syncAccount } from "@/lib/email/sync";
import { apiHandler } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

/** Bouton « Synchroniser maintenant ». Renvoie le bilan (nouveaux, non-lus, erreur éventuelle). */
export const POST = apiHandler(async (_req: NextRequest, ctx: RouteContext<"/api/accounts/[id]/sync">) => {
  const { id } = await ctx.params;
  const result = await syncAccount(id);
  return Response.json(result, { status: result.skipped === "not-found" ? 404 : 200 });
});
