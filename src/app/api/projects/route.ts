import { apiHandler, readJson } from "@/lib/http";
import { createProject, listProjects } from "@/lib/projects";
import { projectCreateSchema } from "@/lib/schemas";

export const dynamic = "force-dynamic";

/** Vue d'ensemble : chaque projet avec son avancement, ses compteurs par colonne, ses retards et ses bloqueurs. */
export const GET = apiHandler(async () => Response.json(await listProjects()));

export const POST = apiHandler(async (req: Request) => {
  const input = projectCreateSchema.parse(await readJson(req));
  return Response.json(await createProject(input), { status: 201 });
});
