import type { NextRequest } from "next/server";
import { z } from "zod";
import { apiHandler, readJson } from "@/lib/http";
import { createIdea, ideaCreateSchema } from "@/lib/youtube/actions";
import { listIdeas } from "@/lib/youtube/queries";

export const dynamic = "force-dynamic";

const querySchema = z.object({ status: z.enum(["NEW", "PLANNED", "DISMISSED"]).default("NEW"), channel: z.string().optional() });

/** Réserve d'idées de vidéos, les plus prometteuses d'abord. */
export const GET = apiHandler(async (req: NextRequest) => {
  const q = querySchema.parse(Object.fromEntries(req.nextUrl.searchParams));
  return Response.json({ ideas: await listIdeas({ status: q.status, channelRef: q.channel, take: 100 }) });
});

export const POST = apiHandler(async (req: NextRequest) => {
  const idea = await createIdea(ideaCreateSchema.parse(await readJson(req)));
  return Response.json({ id: idea.id }, { status: 201 });
});
