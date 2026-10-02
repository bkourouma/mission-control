import type { NextRequest } from "next/server";
import { cardUpdatedLine, logAgent } from "@/lib/agent/log";
import { agentCardPatchSchema } from "@/lib/agent/schemas";
import { requireAgentToken } from "@/lib/auth";
import { apiHandler, readJson } from "@/lib/http";
import { updateCard } from "@/lib/projects";

export const dynamic = "force-dynamic";

/** Modifie une carte (title, description, status, priority, blocker, dueDate ; au moins un champ). Changer `status` la déplace. Pas de DELETE. */
export const PATCH = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/agent/cards/[id]">) => {
  requireAgentToken(req);
  const { id } = await ctx.params;
  const patch = agentCardPatchSchema.parse(await readJson(req));
  const card = await updateCard(id, patch);
  logAgent(cardUpdatedLine(card.id, patch));
  return Response.json(card);
});
