import type { NextRequest } from "next/server";
import { apiHandler, readJson } from "@/lib/http";
import { createSite, DUPLICATE_DOMAIN_CODE, findSiteByDomain, listSites } from "@/lib/seo/sites";
import { siteCreateSchema } from "@/lib/seo/sites-schemas";

export const dynamic = "force-dynamic";

/** Les sites et les dossiers (`?archives=1` inclut les sites archivés). */
export const GET = apiHandler(async (req: NextRequest) => {
  const includeArchived = req.nextUrl.searchParams.get("archives") === "1";
  return Response.json(await listSites({ includeArchived }));
});

/** Crée un site. Un domaine déjà suivi (site archivé compris) est refusé tant que la demande ne porte pas la confirmation. */
export const POST = apiHandler(async (req: NextRequest) => {
  const raw = await readJson(req);
  const input = siteCreateSchema.parse(raw);
  const confirmed = typeof raw === "object" && raw !== null && (raw as Record<string, unknown>).confirmDuplicateDomain === true;
  if (!confirmed) {
    const existing = await findSiteByDomain(input.domain);
    if (existing) {
      return Response.json(
        {
          error: `Ce domaine est déjà suivi par le site « ${existing.name} ».`,
          code: DUPLICATE_DOMAIN_CODE,
          existingSite: { id: existing.id, name: existing.name, archived: existing.archived },
        },
        { status: 409 },
      );
    }
  }
  return Response.json(await createSite(input), { status: 201 });
});
