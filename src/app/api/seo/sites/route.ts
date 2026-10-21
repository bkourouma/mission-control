import type { NextRequest } from "next/server";
import { apiHandler, readJson } from "@/lib/http";
import { createSite, listSites } from "@/lib/seo/sites";
import { siteCreateSchema } from "@/lib/seo/sites-schemas";

export const dynamic = "force-dynamic";

/** Les sites et les dossiers (`?archives=1` inclut les sites archivés). */
export const GET = apiHandler(async (req: NextRequest) => {
  const includeArchived = req.nextUrl.searchParams.get("archives") === "1";
  return Response.json(await listSites({ includeArchived }));
});

/** Crée un site. */
export const POST = apiHandler(async (req: NextRequest) => {
  const input = siteCreateSchema.parse(await readJson(req));
  return Response.json(await createSite(input), { status: 201 });
});
