import { logAgent, projectCreatedLine } from "@/lib/agent/log";
import { requireAgentToken } from "@/lib/auth";
import { apiHandler, readJson } from "@/lib/http";
import { createProject, listProjects } from "@/lib/projects";
import { projectCreateSchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

/**
 * API de l'agent OpenClaw  (Authorization: Bearer <AGENT_TOKEN>) — aucune suppression, aucun réglage.
 *
 *  GET  → tous les projets : avancement, compteurs par colonne, retards, bloqueurs, dépôts (CI, dernier commit).
 *  POST → crée un projet {name, description?, repos?} (201). `repos` : « proprietaire/depot » ou adresse GitHub.
 */
export const GET = apiHandler(async (req: Request) => {
  requireAgentToken(req);
  return Response.json(await listProjects());
});

export const POST = apiHandler(async (req: Request) => {
  requireAgentToken(req);
  const project = await createProject(projectCreateSchema.parse(await readJson(req)));
  logAgent(projectCreatedLine(project.name));
  return Response.json(project, { status: 201 });
});
