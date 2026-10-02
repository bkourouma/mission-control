import { requireAgentToken } from "@/lib/auth";
import { getEnv } from "@/lib/env";
import { apiHandler } from "@/lib/http";
import { composeProjectsDigest } from "@/lib/digest";
import { listProjects } from "@/lib/projects";

export const dynamic = "force-dynamic";

/**
 * Tour d'horizon prêt à transmettre sur WhatsApp  (Authorization: Bearer <AGENT_TOKEN>)
 *  GET → {"text":"🗂️ 5 projets actifs · …"} : même texte que le résumé du matin (projets actifs, tri par urgence).
 */
export const GET = apiHandler(async (req: Request) => {
  requireAgentToken(req);
  const text = composeProjectsDigest(await listProjects(), { appUrl: getEnv().APP_URL, title: "📋 Point sur les projets" });
  return Response.json({ text });
});
