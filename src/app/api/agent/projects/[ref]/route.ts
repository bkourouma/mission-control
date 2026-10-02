import type { NextRequest } from "next/server";
import { resolveProject } from "@/lib/agent/resolve";
import { requireAgentToken } from "@/lib/auth";
import { apiHandler } from "@/lib/http";
import { getProject } from "@/lib/projects";

export const dynamic = "force-dynamic";

/**
 * Un projet et ses cartes. `ref` = id exact, nom du projet (casse, accents et espaces extérieurs ignorés)
 * ou nom court d'un de ses dépôts. Aucun résultat → 404 ; plusieurs → 409 avec les candidats (id + nom).
 */
export const GET = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/agent/projects/[ref]">) => {
  requireAgentToken(req);
  const { ref } = await ctx.params;
  return Response.json(await getProject((await resolveProject(ref)).id));
});
