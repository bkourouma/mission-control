import type { NextRequest } from "next/server";
import { cardCreatedLine, logAgent } from "@/lib/agent/log";
import { resolveProject } from "@/lib/agent/resolve";
import { agentCardCreateSchema } from "@/lib/agent/schemas";
import { requireAgentToken } from "@/lib/auth";
import { apiHandler, readJson } from "@/lib/http";
import { createCard } from "@/lib/projects";

export const dynamic = "force-dynamic";

/** Ajoute une carte {title, description?, status?, priority?, blocker?, dueDate?} en bas de sa colonne (201). `ref` : voir GET /api/agent/projects/[ref]. */
export const POST = apiHandler(async (req: NextRequest, ctx: RouteContext<"/api/agent/projects/[ref]/cards">) => {
  requireAgentToken(req);
  const { ref } = await ctx.params;
  const input = agentCardCreateSchema.parse(await readJson(req));
  const project = await resolveProject(ref);
  const card = await createCard(project.id, input);
  logAgent(cardCreatedLine(card.title, project.name));
  return Response.json(card, { status: 201 });
});
