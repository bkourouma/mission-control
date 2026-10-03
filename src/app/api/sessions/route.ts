import type { NextRequest } from "next/server";
import { listSessions } from "@/lib/claude-sessions";
import { apiHandler } from "@/lib/http";

export const dynamic = "force-dynamic";

/** Sessions Claude du PC et du cloud : `?projectId=…` pour un seul projet. */
export const GET = apiHandler(async (req: NextRequest) => {
  const projectId = req.nextUrl.searchParams.get("projectId") || undefined;
  return Response.json(await listSessions(projectId));
});
